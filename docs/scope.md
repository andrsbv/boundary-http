# Protocol subset and threat model

## Intended setting

A local Linux systems lab with untrusted HTTP bytes and a trusted, stable document root on a responsive local filesystem. The process runs as an ordinary user. It never executes a request, invokes a shell, forwards traffic, uploads files or fetches remote resources. The default listener is loopback.

The root configuration, operating system, filesystem mounts and files placed in the root are trusted. This is not a filesystem sandbox, container boundary or production web platform.

## HTTP behavior

- Only HTTP/1.1 GET and HEAD with origin-form targets are supported.
- A Host field must appear exactly once and pass basic character checks. This is not complete hostname/authority validation or virtual hosting; all accepted hosts use the same root.
- Every response has a Content-Length and `Connection: close`. There is one response per connection, with no connection reuse.
- Header terminators must be CRLF. Whitespace before a field's colon, obsolete folding, control characters and duplicate field names are rejected. Some otherwise valid repeated headers are consequently unsupported.
- Content-Length is accepted only as the exact value `0`. Transfer-Encoding, Upgrade and Expect are unsupported. A length/transfer-encoding conflict is rejected before dispatch.
- Buffered bytes beyond the header terminator are rejected. Additional bytes that arrive after dispatch are not processed; the connection closes after its sole response. No proxy/backend parser interaction is involved.
- Request targets are limited to 2,048 bytes, headers to 16 KiB and fields to 64. Response headers never interpolate a client-supplied field.
- HEAD responses omit the body while preserving the selected representation's length. Errors after a valid HEAD is parsed preserve this behavior; malformed requests can receive a generic error body.
- No keep-alive, request bodies, ranges, conditional requests, compression, chunked transfer, TLS, HTTP/2 or HTTP/3.

This subset is intentionally stricter than the full protocol. It is not an RFC conformance claim.

## File access

Targets are percent-decoded once after stripping the query. Dot-prefixed components (including `.` and `..`), empty interior components, NUL, backslashes and control characters are rejected. `/` and trailing slash paths select `index.html`; there is no directory listing.

The root descriptor is opened once. Each relative component is opened with `openat` and `O_NOFOLLOW`; intermediate components must be directories. The final descriptor is opened non-blocking, checked with `fstat`, and must be a regular file within the size limit. A FIFO cannot block a worker during open. Failed access returns a generic error without reflecting the path or file contents.

Root ancestors, hard links, bind mounts, device nodes and files deliberately placed by the root owner are not contained by this design. Use a static root owned by a trusted administrator. A same-size in-place file mutation is not detected; prefer immutable files and atomic deployment patterns. The server is not antivirus or a content-safety filter.

## Resource limits

- Header, worker-wait and response-write stages each have a fresh absolute deadline; ordinary byte progress does not extend it.
- Timers are checked between epoll batches with a 50 ms wait interval. Scheduling and processing can make observed expiry later than the nominal deadline.
- At the connection cap, newly accepted sockets close without an HTTP response. At the worker cap, a parsed file request receives 503.
- Queued, active and unconsumed completed file work share one bound. Timed-out tasks can continue in workers, but remain counted until their result is consumed.
- A file over `--max-file-bytes` returns 413. When existing reservations leave too little space for a valid GET, the worker returns 503. The [shared budget](body-budget.md) covers file data from allocation to destruction. HEAD skips the file read, including change detection during reads.
- Per-response buffering and configurable limits can still consume substantial memory. The process is not hardened against all CPU, memory, kernel-backlog or operating-system exhaustion scenarios.
- Shutdown has a network drain deadline, not a guaranteed total exit deadline. An in-progress filesystem read cannot be canceled by this mechanism.

## Observability

`/_health` returns a fixed JSON status. `/_metrics` reports accepted connections, currently active connections (including the metrics request), fully sent responses, timeouts, overload rejections and [file body counters](body-budget.md#metrics). “Sent” means accepted by the local socket send path, not acknowledged or processed by the client. These counters are process-local and reset on restart.

No request paths, Host values, bodies or secrets are logged. Startup prints the configured address and selected port; shutdown prints aggregate counters. Explicitly exposing the listener also exposes these endpoints.
