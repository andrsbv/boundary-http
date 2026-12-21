# Ownership before concurrency

The reactor is the only thread that accepts, reads, writes and closes client sockets. Workers receive a request and a monotonically increasing connection ID, never the client descriptor. A late result is discarded when its connection ID is no longer in the reactor map.

```mermaid
flowchart TD
    S["Client sockets"] --> R["epoll reactor"]
    R --> Q["Bounded task queue"]
    Q --> W["File workers"]
    W --> C["Completion queue"]
    C -->|"eventfd notification"| R
    R -->|"non-blocking response"| S
```

## Connection stages

1. **Reading:** accept a non-blocking socket, establish an absolute deadline, and incrementally look for the end of bounded headers. Parse the full header once. Delimiter and CRLF boundary checks inspect new bytes instead of repeatedly scanning the accumulated prefix.
2. **Waiting:** submit a bounded file task and remove the client from the epoll interest set. The reactor still owns the descriptor and expires it if its deadline is reached. Health/metrics and parser errors bypass the file pool.
3. **Writing:** a completion returns a fully constructed response. Re-register the socket for writable events and send at most 64 KiB per event. Preserve the offset after a partial write or `EAGAIN`. Close after the response is sent.

Accepts are limited to 64 per event-loop iteration. Client buffers are capped by the header or file-size limits. Epoll uses level-triggered readiness; no edge-triggered drain invariant is claimed.

## Worker capacity means all outstanding work

The pool's capacity includes queued tasks, active handlers and completed results that the reactor has not consumed. A fast producer cannot bypass the bound by moving work from the task queue into the completion queue. Credits are returned when `take()` transfers completed results to the reactor.

The completion queue is protected by the same mutex as the work counter. `eventfd` is a wake-up signal, not the source of truth for completion count. A stale wake-up is harmless; the reactor drains the queue under its lock.

The default limits are four workers, 32 outstanding file tasks, 128 client connections, 16 KiB of request headers and 1 MiB per file. The [shared body budget](body-budget.md) defaults to 64 MiB. A worker reserves the file length before allocating the final response. Moving that response transfers the reservation to the completion queue and then to the reactor. Consuming a task frees its pool slot. The byte charge lasts until the response is destroyed, including when a late completion is discarded. HEAD uses the size from `fstat` without reading file contents.

The budget covers logical file bytes. A memory estimate must also account for headers, control and error responses, unused string capacity, allocator overhead and socket buffers.

## Shutdown and failure

SIGINT/SIGTERM are blocked before worker creation and consumed through `signalfd`. The reactor closes the listener and drains network work for the configured interval. Closed connection generations reject later completions. On destruction, the pool drops queued tasks and joins running workers before its event descriptor and document root are destroyed.

The drain timer does not interrupt a blocking regular-file read. Slow or unresponsive filesystems can delay process exit. Worker exceptions become 500 responses when possible; memory exhaustion is not a recoverable guarantee.

## Useful files

- `src/main.cpp`: reactor, connection states, limits and signals.
- `src/http.cpp`: strict parser, target decoding and response framing.
- `src/files.cpp`: descriptor-relative access and bounded file reads.
- `src/pool.cpp`: task/completion accounting and worker lifecycle.
- `tests/unit.cpp`: framing/path checks and a synchronized saturation scenario.
- `tests/test_server.py`: real sockets, failure paths and descriptor recovery.

## Primary references

- [Linux epoll](https://man7.org/linux/man-pages/man7/epoll.7.html)
- [Linux eventfd](https://man7.org/linux/man-pages/man2/eventfd.2.html)
- [Linux open/openat](https://man7.org/linux/man-pages/man2/openat.2.html)
- [HTTP/1.1 messaging: RFC 9112](https://www.rfc-editor.org/rfc/rfc9112.html)

These documents explain the underlying APIs and protocol. The supported subset and design decisions here belong to Boundary HTTP.
