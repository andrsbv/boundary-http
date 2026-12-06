# Verification record

Recorded on **2026-12-06**. These are observed checks for an experimental release, not a security audit or a claim of protocol completeness.

## Local results

Linux x86_64, GCC 14.2.0, Python 3.12.16. The optimized build uses C++20, `-O2` and warnings as errors (`-Wall -Wextra -Wpedantic -Wconversion -Werror`).

| Check | Observed result |
| --- | --- |
| `make test` | 51 core checks and 24 black-box socket tests passed |
| Seeded parser/path exercise | 10,000 smoke inputs completed; this is not coverage-guided fuzzing |
| AddressSanitizer + UndefinedBehaviorSanitizer | The same suite passed with leak detection disabled locally |
| Descriptor recovery | The server returned to its warmed-up `/proc/PID/fd` baseline after connection churn |
| Loopback benchmark | 1,000 requests, concurrency 16, 4,096-byte bodies; every response status and payload verified |

This execution environment runs under tracing, which prevents LeakSanitizer from operating. The local sanitizer command was `ASAN_OPTIONS=detect_leaks=0 make sanitize`; after correcting the churn test's overload expectation, the already instrumented binaries passed with `ASAN_OPTIONS=detect_leaks=0 make test`. No local leak-detection result is claimed. The GitHub Actions sanitizer job uses `make sanitize` without that override.

The churn test accepts a correctly framed 503 while bounded file work is saturated, validates every successful response body, and requires twelve successful requests within three seconds. It does not assume that disconnected clients instantly cancel worker I/O.

## Continuous verification

[GitHub Actions](https://github.com/andrsbv/boundary-http/actions/workflows/ci.yml) runs the full suite with GCC and Clang on Ubuntu 24.04, a benchmark correctness smoke check for each compiler, and a separate AddressSanitizer/UndefinedBehaviorSanitizer build. Read each run's outcome; workflow configuration alone is not evidence that a run passed.

The [first complete verification run](https://github.com/andrsbv/boundary-http/actions/runs/47625854719) passed all three jobs for source commit [`8b182fc`](https://github.com/andrsbv/boundary-http/commit/8b182fc48307e9b63b9bd21b68fadad5fad0e618): GCC, Clang and the sanitizer build. Each ran the 51 core checks, 10,000 seeded smoke inputs and 24 socket tests. The sanitizer job ran with default Linux leak detection, without the local `detect_leaks=0` override. Both compiler jobs also passed the 100-request benchmark correctness smoke check.

## Recorded benchmark

[benchmark.json](benchmark.json) contains the measured result and the tested binary's SHA-256. The optimized binary was rebuilt after the sanitizer run.

```bash
make clean
make
python3 tools/benchmark.py --requests 1000 --concurrency 16 --bytes 4096
```

This single local run measured **2,187.74 requests/second**, with **6.152 ms median** and **14.824 ms p95** request latency. It includes Python client overhead and a new TCP connection per request, uses loopback and shared CPU resources, and excludes TLS. It does not establish production capacity, a stable performance baseline, or superiority to another server. The harness checks correctness and fails on unexpected responses; it is not an independent load generator.

## Remaining gaps

No external security audit, coverage-guided fuzzing, ThreadSanitizer run, long-duration soak test, memory-usage benchmark or remote-network capacity study has been performed. Equal-size file mutation, unresponsive filesystems and exhaustive operating-system resource exhaustion remain outside the verified scenarios. See [scope.md](scope.md).
