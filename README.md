# Boundary HTTP

An experimental C++20 file server for Linux. One `epoll` reactor owns the sockets. A worker pool reads files and hands each response back with a reservation for its body bytes.

[Run locally](#run-it) · [Architecture](docs/architecture.md) · [Compare 14 recordings](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html?pair=3&us=10000#order) · [Español](docs/README.es.md)

[![Verify](https://github.com/andrsbv/boundary-http/actions/workflows/ci.yml/badge.svg)](https://github.com/andrsbv/boundary-http/actions/workflows/ci.yml)

## Can one more byte change the response?

A client stops reading an 8 MiB response. A second client requests a one-byte file. The worker has already finished reading the large file, but the reactor still holds the response.

| Shared file body limit | Second GET | HEAD on the large file | After the slow reader disconnects |
| ---: | --- | --- | --- |
| 8,388,608 bytes | 503 | 200, no body | GET succeeds |
| 8,388,609 bytes | 200 | 200, no body | GET succeeds |

[Run the experiment](docs/body-budget.md) · [Reservation code](include/boundary/budget.hpp) · [Socket tests](tests/test_server.py)

The cap counts file payloads across workers, queued results and sockets. Headers, allocator overhead and kernel buffers are outside that count.

## Run it

Requires Linux, GCC 12+ or a C++20-capable Clang, Make and Python 3 for tests. WSL2 with a Linux distribution is suitable. No third-party C++ libraries are required.

```bash
git clone https://github.com/andrsbv/boundary-http.git
cd boundary-http
make
./build/boundary-http --root www --port 8080
```

Use a second terminal to check the response headers and counters.

```bash
curl -i http://127.0.0.1:8080/
curl -I http://127.0.0.1:8080/
curl http://127.0.0.1:8080/_metrics
```

The default bind address is **127.0.0.1**. `--port 0` selects an available port and prints it. Send SIGINT or SIGTERM to stop accepting connections and drain existing network work.

## What is implemented

| Mechanism | Behavior you can inspect |
| --- | --- |
| Level-triggered `epoll` | One reactor owns every client socket and handles nonblocking reads and writes |
| Worker pool + `eventfd` | One limit covers queued, running and completed file tasks |
| Connection generations | Late worker completions cannot target a reused file descriptor |
| Explicit overload behavior | A full pool or exhausted file budget returns 503. Excess connections close at the admission limit |
| Absolute stage deadlines | Sending occasional bytes does not indefinitely extend a header deadline |
| Descriptor-relative file access | `openat` walks each component. The server rejects dot paths, symlinks and non-regular files |
| Strict framing subset | GET/HEAD, HTTP/1.1, one response per connection and checks for duplicate headers |
| Observable shutdown | Stop accepting, drain network work, close remaining connections and emit aggregate counters |

Socket readiness is asynchronous. File reads block only the worker that owns them.

## Verify the server

The suite runs 68 C++ checks, 26 socket tests and 8 tests of the benchmark and latency calculations. [Verification history](docs/verification.md) · [Protocol and resource limits](docs/scope.md)

```bash
make test
make sanitize
make clean
make
python3 tools/benchmark.py --requests 1000 --concurrency 16 --bytes 4096
```

The suite covers fragmented requests, half-closes, partial writes, concurrent clients, disconnect churn, descriptor recovery, slow headers/readers, connection admission, file bounds and shutdown. Core checks also exercise worker-capacity accounting and 10,000 seeded parser/path smoke inputs.

The benchmark starts its **own loopback server**, warms it up, opens one TCP connection per request and validates response status and bytes. It reports throughput, latency and environment details. Python-client overhead, shared CPU scheduling and connection setup affect the result. These measurements are not a production capacity claim or a comparison with nginx. See the [recorded experiment](docs/benchmark.json).

## Change one constraint

```bash
./build/boundary-http --root www --port 8080 \
  --threads 2 --max-pending 8 --max-connections 64 --timeout-ms 1000
```

`--help` documents all bounds. The default maximum file size is 1 MiB. The default shared file body limit is 64 MiB. Set `--max-buffered-bytes` to at least `--max-file-bytes`. `/_health` and `/_metrics` expose only process-local health and aggregate counters.

## Recorded latency

[Compare pairs 3 and 6](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html?pair=3&us=10000#order). Two 24-client runs missed the 10 ms deadline 402 and 406 times per 1,000 requests. Their longest runs of misses were **14 and 7** in submission order. The [data and counting method](docs/bursts.md) cover the six new pairs. All 14 recordings predate the shared byte limit.

<details>
<summary>Explore the original two recordings and load your own</summary>

## How many requests took longer than 10 ms?

The [latency explorer](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html) opens two recordings of the same binary. With four client threads, 3 of 1,000 requests missed that budget. With 24, 453 missed it. Move the time limit or select **99%** to find the smallest budget covering that share of requests in each recording. At 10 ms, jump to the longest streak in B. Submissions 157 through 171 all ran late. Inspect individual requests with the arrow keys or export their times as CSV. These are individual loopback runs on a shared machine.

[**Hold the miss count fixed**](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html?us=10000#order). The 24-client run had 15 consecutive misses starting at request 157. Only 0.3340% of uniformly reordered placements with the same miss count would have a streak that long or longer. [Derivation and exact results](docs/order.md) explain the ordering assumption and why this cannot establish a cause. Use [tools/streaks.py](tools/streaks.py) on any binary sequence without installing dependencies.

[**Find a budget for consecutive misses**](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html#streaks). Allow three late submissions in a row. The minimum across these two runs is **20.518 ms**. Reduce it by one microsecond and requests 164 through 167 in B all miss. [Algorithm and checks](docs/verification.md#minimum-budget-for-a-run-of-misses)

[**Jump to widest gap**](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html?us=3200) finds the earliest deadline with the largest difference in completion rates. At 3.200 ms, 983 of 1,000 requests in A finished on time, compared with 59 in B. The 92.4 percentage point gap describes these recordings. The calculation counts tied observations together and works with unequal sample sizes.

**Inspect the slowest 1%.** Select Top 1% to magnify the last percentile. The cursor stays at the current deadline. Use the two arrows to visit the next or previous distinct measured time across both recordings. Ties move together and all counts still use the complete sample.

**Link to view** preserves the deadline in microseconds, rank floor, time scale and streak limit for the supplied recordings. [Replay 20.517 ms at a three-miss limit](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html?us=20517&streak=3#streaks). Loading a local file removes the link until you reset the viewer.

To compare your own measurements, build the server on Linux and record two files. Open the [viewer](docs/latency.html) locally or use the hosted version. Choose **Load A** and **Load B**. The browser reads both files locally.

```bash
make
python3 tools/benchmark.py --requests 1000 --concurrency 4 --samples > a.json
python3 tools/benchmark.py --requests 1000 --concurrency 24 --samples > b.json
```

The client checks the HTTP status and compares the whole body on every request. Each measured request opens its own TCP connection. The recordings exclude 25 warmups. The server receives traffic only on loopback. See [measurement details](docs/verification.md#latency-explorer).

</details>

## Scope

This is an educational, experimental server with a deliberately narrow protocol surface. It has **no TLS, authentication, keep-alive, request bodies, chunked transfer, HTTP/2, reverse-proxy behavior or production hardening claim**. It is stricter than general HTTP/1.1 in several places. Use a trusted, stable local document root. The network drain timer cannot cancel a filesystem read.

Read the [scope and threat model](docs/scope.md) before experimenting. Passing tests does not establish resistance to every denial-of-service or filesystem race.

## Contribute

A useful contribution includes a failing scenario, the fix, and the invariant it protects. See [CONTRIBUTING.md](CONTRIBUTING.md), [ROADMAP.md](ROADMAP.md) and [SECURITY.md](SECURITY.md).

Created by [Andrés Bohórquez](https://github.com/andrsbv). Licensed under [MIT](LICENSE).
