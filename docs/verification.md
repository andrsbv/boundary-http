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

## Latency explorer

The [six later pairs](bursts.md) use a separate build and alternate which concurrency runs first. The original pair below remains the default.

[Open the latency explorer](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html). The two original JSON recordings use the optimized build with the same binary digest, four workers, a pending queue of 128 and a 4,096-byte response. Both ran on the same shared host, sequentially, with four client threads first. Each run includes 1,000 measured requests after 25 warmups.

| Client threads | Median | p95 | Maximum | Over 10 ms |
| --- | ---: | ---: | ---: | ---: |
| [4](traces/c4.json) | 1.3255 ms | 2.627 ms | 26.690 ms | 3 |
| [24](traces/c24.json) | 9.3155 ms | 21.510 ms | 59.793 ms | 453 |

Use `--samples` to include integer microseconds in submission order. Timing starts when the client thread begins its request and ends after byte verification. Submission order can differ from completion order. The measurements are client-side elapsed times. They cannot isolate the server queue, worker service time or client scheduling.

The median averages the two middle samples for even counts. Current p95 and p99 use nearest rank. The older standalone `benchmark.json` used a zero-based index of `floor(0.95 × n)` for p95. It has no individual samples. Record new files before comparing percentiles.

The chart samples the cumulative distribution at 1,001 evenly spaced times. The table and CSV use all original timings, including values beyond the current chart scale. A request at exactly the budget counts as within it. The viewer checks the schema, units, bounds and sample count. It recomputes percentiles and cannot authenticate user-supplied recordings.

Regenerate and verify the self-contained HTML using Python and Node.js.

```bash
python3 tools/build_viewer.py
python3 tools/build_viewer.py --check
node tests/test_viewer.js
```

## Minimum budget for a run of misses

For an allowance of `k` consecutive misses, every window of `k+1` submissions must include at least one request at or below the budget. The exact minimum is therefore the largest window minimum. A window longer than the entire run imposes no constraint. The requirement across both recordings is the larger of the two minima.

The viewer computes all window sizes with a monotone stack. Each sample enters and leaves once. An entry's span extends to the next smaller or equal value on the right and the previous strictly smaller one on the left. A backwards maximum fills smaller windows. This costs linear time and space per recording with constant time to look up a threshold.

For `k=3` the 24-client recording needs 20,518 μs. At 20,517 μs, submissions 164 through 167 are all late. The 4-client recording needs 8,311 μs. These are observations in submission order. The samples do not identify wall-clock outage duration. The Node suite checks every allowance on both recordings against a direct scan and tests all 3,279 traces of length one through seven over three distinct latencies.
