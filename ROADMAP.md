# Roadmap

## Implemented in 0.1.0

- Non-blocking socket reactor, bounded file workers and eventfd completions.
- Strict GET/HEAD parsing, stage deadlines and connection admission.
- Descriptor-relative file reads and documented filesystem assumptions.
- Shutdown drain, local counters, socket tests, sanitizer target and loopback benchmark.

## On main

- A [shared file body budget](docs/body-budget.md), independent of the file size and task limits.
- Fourteen [recorded latency traces](docs/bursts.md) and an offline explorer for comparing consecutive misses.

## Candidate next work

- Coverage-guided fuzzing with a retained, minimized corpus.
- A repeatable RSS/CPU experiment across payload sizes and concurrency levels.
- Fairness measurements under mixed slow/fast clients.
- Measure allocator overhead, header storage and kernel socket memory separately from file bodies.
- A sendfile implementation with explicit ownership and partial-send tests, compared under the same workload.

Keep-alive, additional framing, TLS and authentication are deliberately outside the initial scope. They require a protocol/design review rather than a checkbox implementation. There is no promised delivery schedule.
