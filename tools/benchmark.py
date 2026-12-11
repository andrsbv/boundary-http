"""A reproducible loopback experiment, not a production capacity rating."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import http.client
import json
import os
from pathlib import Path
import platform
import select
import statistics
import subprocess
import tempfile
import time


def summary(samples):
    """Integer microseconds, median of the middle pair and nearest-rank p95."""
    ordered = sorted(samples)
    if not ordered:
        raise ValueError("supply at least one latency")
    return {"p50": statistics.median(ordered) / 1000,
            "p95": ordered[(95 * len(ordered) - 1) // 100] / 1000,
            "max": ordered[-1] / 1000}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", type=Path, default=Path("build/boundary-http"))
    parser.add_argument("--requests", type=int, default=1000)
    parser.add_argument("--concurrency", type=int, default=16)
    parser.add_argument("--bytes", type=int, default=4096)
    parser.add_argument("--samples", action="store_true",
                        help="include integer microseconds in request submission order for the viewer")
    args = parser.parse_args()
    if not (1 <= args.requests <= 100000 and 1 <= args.concurrency <= 64 and 1 <= args.bytes <= 1048576):
        parser.error("bounds: requests 1..100000, concurrency 1..64, bytes 1..1048576")
    binary = args.binary.resolve()
    with tempfile.TemporaryDirectory() as temp:
        payload = b"b" * args.bytes
        (Path(temp) / "payload.bin").write_bytes(payload)
        proc = subprocess.Popen([str(binary), "--root", temp, "--port", "0", "--max-pending", "128"],
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            if not select.select([proc.stdout], [], [], 5)[0]:
                raise RuntimeError("server readiness timed out")
            ready = proc.stdout.readline().strip()
            if not ready.startswith("LISTENING 127.0.0.1:"):
                raise RuntimeError("server startup failed")
            port = int(ready.rsplit(":", 1)[1])

            def request(_):
                started = time.perf_counter()
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                try:
                    conn.request("GET", "/payload.bin")
                    response = conn.getresponse()
                    body = response.read()
                    if response.status != 200 or body != payload:
                        raise RuntimeError("response correctness check failed")
                    return round((time.perf_counter() - started) * 1_000_000)
                finally:
                    conn.close()

            for i in range(25):
                request(i)
            started = time.perf_counter()
            with ThreadPoolExecutor(max_workers=args.concurrency) as pool:
                latencies = list(pool.map(request, range(args.requests)))
            elapsed = time.perf_counter() - started
            result = {
                "experiment": "loopback, one GET per TCP connection, 25 warmups, verified payloads",
                "requests": args.requests, "concurrency": args.concurrency, "payload_bytes": args.bytes,
                "server_workers": 4, "server_max_pending": 128,
                "elapsed_seconds": round(elapsed, 6), "requests_per_second": round(args.requests / elapsed, 2),
                "latency_ms": summary(latencies),
                "percentiles": "median and nearest-rank p95, measured to the nearest microsecond",
                "environment": {"system": platform.system(), "kernel": platform.release(),
                                "architecture": platform.machine(), "python": platform.python_version(),
                                "visible_logical_cpus": os.cpu_count()},
                "binary_sha256": hashlib.sha256(binary.read_bytes()).hexdigest(),
                "limits": "Shared execution environment. Python client and loopback affect results; no TLS, keep-alive, remote network or competing-server comparison. Not production capacity."
            }
            if args.samples:
                result["samples"] = {"schema": "boundary-latency-v1", "unit": "us",
                                     "order": "submission", "values": latencies}
        finally:
            if proc.poll() is None:
                proc.terminate()
            try:
                _, error = proc.communicate(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill(); proc.communicate()
                raise RuntimeError("server shutdown timed out")
        if proc.returncode != 0:
            raise RuntimeError("server failed: " + error)
        print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
