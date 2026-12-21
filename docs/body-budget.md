# When a file worker finishes before the socket

A task slot becomes available when the reactor collects a completed response. A slow client may still need the entire response buffer. The worker count alone cannot bound those bytes.

The server now has two independent limits. `--max-file-bytes` applies to one file and defaults to 1 MiB. `--max-buffered-bytes` applies to the sum of reserved file lengths and defaults to 64 MiB. Startup requires the second limit to cover the first, so every allowed file can fit in an idle server.

## Reproduce the one-byte difference

From the project root on Linux, run the focused socket test and the C++ ownership tests.

```sh
make
python3 -m unittest discover -s tests -p test_server.py -k budget -v
make build/unit-tests
./build/unit-tests
```

The [socket test](../tests/test_server.py) starts a fresh server per case on a local ephemeral port. The first client sets a small receive buffer, requests an 8 MiB file and reads only the first 12 bytes of the response. It waits for a 200 status before the second request. Both cases set the file size cap to 8,388,608 bytes.

| Observation | Shared limit 8,388,608 | Shared limit 8,388,609 |
| --- | ---: | ---: |
| Bytes reserved before the second GET | 8,388,608 | 8,388,608 |
| GET for one byte | 503 | 200 |
| Peak reserved bytes | 8,388,608 | 8,388,609 |
| Body rejections | 1 | 0 |
| HEAD for 8 MiB | 200 | 200 |
| Empty GET and health endpoint | 200 | 200 |
| Bytes reserved after the disconnect settles | 0 | 0 |
| Retried one-byte GET | 200 | 200 |

Twelve consecutive paired runs on Linux x86-64 with GCC 14.2.0 passed these checks. This is an admission test. It makes no estimate of throughput or total resident memory. It depends on an 8 MiB response exceeding the socket buffers available to the stalled stream. The test checks this precondition through the live reservation count.

## Following the bytes

1. [Files::serve](../src/files.cpp) opens a regular file and checks the per-file cap. An oversized file returns 413. HEAD builds headers from the file metadata and skips the body read.
2. [BodyBudget](../include/boundary/budget.hpp) compares the requested size to the remaining capacity under one mutex. It subtracts before comparing to avoid an overflowing sum. A rejected reservation returns 503 before allocating the payload. The mutex is released before file or socket I/O.
3. The worker reads directly into the final response after its headers. A move-only [Output](../include/boundary/files.hpp) carries the reservation through the [completion queue](../src/pool.cpp) into the [reactor](../src/main.cpp). Partial writes keep the full charge because the buffer remains allocated.
4. The response destroys its string before releasing the reservation. A successful write, disconnect, timeout, discarded late completion or exception all release ownership. A worker still reading after a connection expires keeps the charge until its result is discarded.

The [C++ tests](../tests/unit.cpp) let eight threads request four bytes each from a twelve-byte pool. Successful reservations stay live until all attempts finish. Exactly three fit. Separate checks cover replacing a charged buffer, rejecting an overflowing request, exceptions and late results.

## Metrics

`GET /_metrics` includes a synchronized snapshot of the four body counters.

| Field | Meaning |
| --- | --- |
| `body_bytes_limit` | Configured shared file payload limit |
| `body_bytes_in_use` | Sum of lengths for current reservations |
| `body_bytes_peak` | Largest sum since startup |
| `body_rejections` | GET requests rejected for insufficient shared capacity, also included in `overload_rejections` |

The counts exclude headers, control and error responses, spare string capacity, allocator metadata, kernel buffers and file cache. Health and metrics bypass the worker pool and byte budget. They still require a connection slot. HEAD and empty file requests still use the worker pool.
