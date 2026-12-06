# Roadmap

## Implemented in 0.1.0

- Non-blocking socket reactor, bounded file workers and eventfd completions.
- Strict GET/HEAD parsing, stage deadlines and connection admission.
- Descriptor-relative file reads and documented filesystem assumptions.
- Shutdown drain, local counters, socket tests, sanitizer target and loopback benchmark.

## Candidate next work — not implemented

- Coverage-guided fuzzing with a retained, minimized corpus.
- A repeatable RSS/CPU experiment across payload sizes and concurrency levels.
- Fairness measurements under mixed slow/fast clients.
- Separate per-request and global output-memory budgets.
- A sendfile implementation with explicit ownership and partial-send tests, compared under the same workload.

Keep-alive, additional framing, TLS and authentication are deliberately outside the initial scope. They require a protocol/design review rather than a checkbox implementation. There is no promised delivery schedule.
