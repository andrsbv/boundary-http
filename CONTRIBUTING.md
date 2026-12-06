# Contributing

Start with a reproducible behavior: a raw request, a connection sequence, a filesystem fixture or a measured resource limit. Use synthetic local data only. Do not test a third-party server through this project.

1. Explain the invariant and the supported scope it affects.
2. Add a focused regression with a safe counterpart when appropriate.
3. Run `make test` and `make sanitize` on Linux.
4. Document protocol, resource-limit or shutdown changes. Preserve sole reactor ownership of client sockets and bounded completion accounting.

Performance claims need the command, build configuration, payload, concurrency, environment and correctness checks. Do not publish an isolated requests/second number as a general capacity rating.

Please discuss keep-alive, new request framing or filesystem model changes first: each changes the security assumptions and needs additional tests. Read [SECURITY.md](SECURITY.md) for private reports.
