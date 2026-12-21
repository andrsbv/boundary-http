# Changelog

## Unreleased

- Limit concurrent file body bytes with `--max-buffered-bytes` (64 MiB by default). When a valid body cannot fit alongside existing responses, GET returns 503. The file size cap still returns 413.
- Report the file body limit, current usage, peak and rejections in `/_metrics`. The aggregate overload counter includes these rejections.
- Read files into the final response buffer. HEAD uses the opened file's metadata and skips the body read.
- Add a latency explorer, recorded pairs and exact comparisons for runs of misses.

## 0.1.0

Initial experimental release: Linux epoll reactor, C++20 worker pool, strict HTTP/1.1 GET/HEAD subset, bounded file serving, stage deadlines, aggregate counters, shutdown drain, regression fixtures and a loopback benchmark.
