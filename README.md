# Boundary HTTP

### Slow clients. Full queues. Reused descriptors. Make the failure observable.

[![Verify](https://github.com/andrsbv/boundary-http/actions/workflows/ci.yml/badge.svg)](https://github.com/andrsbv/boundary-http/actions/workflows/ci.yml)

A C++20 HTTP server built to answer the questions a happy-path demo skips: what happens when clients drip headers, file work fills the queue, or a worker finishes after its connection has gone away?

Inspect the **epoll reactor**, bounded worker pool and connection-generation checks. Change a limit, run the socket experiments, and observe admission, deadlines and shutdown through aggregate counters. Built for students and engineers learning to reason about concurrency and failure.

| Experiment | Mechanism to inspect |
| --- | --- |
| A client sends headers too slowly | Absolute stage deadlines; a few extra bytes do not reset the clock |
| File work reaches capacity | Bounded accounting and explicit overload behavior |
| A descriptor is closed and reused | Connection generations prevent late work from reaching the new client |
| A run appears fast | The loopback benchmark checks response status and every response body |

The repository includes 24 black-box socket tests, 51 core checks, a recorded benchmark and reproducible verification commands below.

C++20 · Linux · Standard library + Linux APIs · MIT · Experimental 0.1.0

[Architecture](docs/architecture.md) · [Protocol and security boundaries](docs/scope.md) · [Verification](docs/verification.md) · [Español](docs/README.es.md)

## Run it

Requires Linux, GCC 12+ or a C++20-capable Clang, Make and Python 3 for tests. WSL2 with a Linux distribution is suitable. No third-party C++ libraries are required.

```bash
git clone https://github.com/andrsbv/boundary-http.git
cd boundary-http
make
./build/boundary-http --root www --port 8080
```

In another terminal:

```bash
curl -i http://127.0.0.1:8080/
curl -I http://127.0.0.1:8080/
curl http://127.0.0.1:8080/_metrics
```

The default bind address is **127.0.0.1**. `--port 0` selects an available port and prints it. Send SIGINT or SIGTERM to stop accepting connections and drain existing network work.

## What is implemented

| Mechanism | Behavior you can inspect |
| --- | --- |
| Level-triggered `epoll` | One reactor owns every client socket; reads and writes are non-blocking |
| Worker pool + `eventfd` | File reads run off the reactor; bounded pending, running and completed work |
| Connection generations | Late worker completions cannot target a reused file descriptor |
| Explicit overload behavior | File-work saturation returns 503; excess connections close at the admission limit |
| Absolute stage deadlines | Sending occasional bytes does not indefinitely extend a header deadline |
| Descriptor-relative file access | `openat` walks each component; traversal, dot paths, symlinks and non-regular files are rejected |
| Strict framing subset | GET/HEAD, HTTP/1.1, one response per connection; ambiguous lengths and duplicate fields are rejected |
| Observable shutdown | Stop accepting, drain network work, close remaining connections and emit aggregate counters |

Socket readiness is asynchronous; file reads are blocking operations in workers. This is not `io_uring` or asynchronous disk I/O.

## Reproduce behavior before discussing speed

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

`--help` documents all bounds. The default maximum file size is 1 MiB. Responses are buffered: increasing the connection, pending-work and file-size limits also increases possible memory use. `/_health` and `/_metrics` expose only process-local health and aggregate counters.

## Scope

This is an educational, experimental server with a deliberately narrow protocol surface. It has **no TLS, authentication, keep-alive, request bodies, chunked transfer, HTTP/2, reverse-proxy behavior or production hardening claim**. It is stricter than general HTTP/1.1 in several places. Use a trusted, stable local document root; filesystem reads cannot be canceled by the network drain timer.

Read the [scope and threat model](docs/scope.md) before experimenting. Passing tests does not establish resistance to every denial-of-service or filesystem race.

## Contribute

A useful contribution includes a failing scenario, the fix, and the invariant it protects. See [CONTRIBUTING.md](CONTRIBUTING.md), [ROADMAP.md](ROADMAP.md) and [SECURITY.md](SECURITY.md).

Created by [Andrés Bohórquez](https://github.com/andrsbv). Licensed under [MIT](LICENSE).
