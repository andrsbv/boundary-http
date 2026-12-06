# Security policy

Boundary HTTP is an experimental systems laboratory, not a production-hardened server. Only the current development version is maintained; no response-time guarantee or independent audit is claimed.

For a suspected vulnerability, email **andres.bohorquez.villao23@gmail.com** with the version, local reproduction and expected/actual behavior. Avoid publishing private data or exploit details before discussing a fix. Use synthetic requests and an isolated loopback test.

Priority areas include request framing, descriptor ownership, file access escaping the documented model, memory safety and bypasses of configured bounds. Unsupported protocol features and documented filesystem assumptions are described in [docs/scope.md](docs/scope.md).

Keep experiments on loopback with a trusted local root. The project does not provide TLS, authentication or a guarantee against denial of service.
