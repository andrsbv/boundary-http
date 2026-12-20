# Boundary HTTP

A C++20 HTTP server for Linux with an epoll reactor, a bounded file worker pool and per-connection generation checks. I built it to see what happens when workers finish late, queues fill up or a client sends headers one byte at a time.

[**Explore two recorded runs**](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html) · [Run locally](#run-it) · [Architecture](docs/architecture.md) · [Español](docs/README.es.md)

[![Verify](https://github.com/andrsbv/boundary-http/actions/workflows/ci.yml/badge.svg)](https://github.com/andrsbv/boundary-http/actions/workflows/ci.yml)

## Does a long burst repeat?

[**Replay the six new pairs**](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html?pair=3&us=10000#order). Select Pair 3, then Pair 6. With 24 clients, 402 and 406 requests missed the same 10 ms deadline. The longest streak dropped from 14 to 7. The viewer lets you hold the number of bursts fixed too. [All 12 new recordings, exact counts and reproduction steps](docs/bursts.md).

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

## What to test

| Experiment | Mechanism to inspect |
| --- | --- |
| A client sends headers too slowly | Absolute stage deadlines; a few extra bytes do not reset the clock |
| File work reaches capacity | Bounded accounting and explicit overload behavior |
| A descriptor is closed and reused | Connection generations prevent late work from reaching the new client |
| A run appears fast | The loopback benchmark checks response status and every response body |

The repository includes 24 black-box socket tests, two benchmark tests, six tests of streak and burst counts, 51 core checks, raw latency recordings and reproducible verification commands below.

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
