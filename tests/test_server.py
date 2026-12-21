"""Black-box loopback tests; never target an external service."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import select
import socket
import subprocess
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
BIN = Path(os.environ.get("BOUNDARY_HTTP_BIN", ROOT / "build/boundary-http")).resolve()


class RunningServer:
    def __init__(self, root, *options):
        self.process = subprocess.Popen([str(BIN), "--root", str(root), "--port", "0", *options],
                                        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        if not select.select([self.process.stdout], [], [], 5)[0]:
            self.process.kill()
            raise RuntimeError("server did not report readiness")
        line = self.process.stdout.readline().strip()
        if not line.startswith("LISTENING 127.0.0.1:"):
            _, error = self.process.communicate(timeout=3)
            raise RuntimeError(f"startup failed: {line} {error}")
        self.port = int(line.rsplit(":", 1)[1])

    def connect(self):
        return socket.create_connection(("127.0.0.1", self.port), timeout=3)

    def raw(self, data, half_close=False):
        with self.connect() as sock:
            sock.sendall(data)
            if half_close:
                sock.shutdown(socket.SHUT_WR)
            return self.receive(sock)

    @staticmethod
    def receive(sock, chunk=65536):
        pieces = []
        while True:
            try:
                block = sock.recv(chunk)
            except ConnectionResetError:
                break
            if not block:
                break
            pieces.append(block)
        return b"".join(pieces)

    def request(self, target="/hello.txt", method="GET"):
        raw = self.raw(f"{method} {target} HTTP/1.1\r\nHost: localhost\r\n\r\n".encode())
        headers, body = raw.split(b"\r\n\r\n", 1)
        lines = headers.split(b"\r\n")
        return int(lines[0].split()[1]), dict(x.decode().split(": ", 1) for x in lines[1:]), body

    def stop(self):
        if self.process.poll() is None:
            self.process.terminate()
        try:
            _, error = self.process.communicate(timeout=5)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.communicate()
            raise AssertionError("server did not stop")
        if self.process.returncode != 0 or "AddressSanitizer" in error or "runtime error:" in error:
            raise AssertionError(f"server exited {self.process.returncode}: {error}")
        return error

    def __enter__(self):
        return self

    def __exit__(self, *unused):
        self.stop()


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.base = Path(cls.temp.name)
        cls.root = cls.base / "www"
        cls.root.mkdir()
        (cls.root / "hello.txt").write_bytes(b"hello boundary\n")
        (cls.root / "index.html").write_text("<h1>index</h1>")
        (cls.root / "a b.txt").write_text("space")
        (cls.root / "docs").mkdir()
        (cls.root / "docs/index.html").write_text("nested")
        cls.binary = bytes(range(256)) * 3072
        (cls.root / "binary.dat").write_bytes(cls.binary)
        (cls.base / "outside.txt").write_text("PRIVATE_OUTSIDE_MARKER")
        (cls.root / "escape.txt").symlink_to(cls.base / "outside.txt")
        (cls.root / "escape-dir").symlink_to(cls.base, target_is_directory=True)
        (cls.root / ".env").write_text("PRIVATE_DOTFILE_MARKER")
        os.mkfifo(cls.root / "fifo")
        cls.server = RunningServer(cls.root)

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        cls.temp.cleanup()

    def test_get_and_explicit_connection_close(self):
        status, headers, body = self.server.request()
        self.assertEqual((status, body), (200, b"hello boundary\n"))
        self.assertEqual(headers["Content-Length"], str(len(body)))
        self.assertEqual(headers["Connection"], "close")
        self.assertEqual(headers["X-Content-Type-Options"], "nosniff")

    def test_head_retains_get_length_without_body(self):
        status, headers, body = self.server.request(method="HEAD")
        self.assertEqual((status, body), (200, b""))
        self.assertEqual(headers["Content-Length"], "15")

    def test_head_error_has_no_body(self):
        status, headers, body = self.server.request("/missing", "HEAD")
        self.assertEqual((status, body), (404, b""))
        self.assertGreater(int(headers["Content-Length"]), 0)

    def test_index_and_nested_index(self):
        self.assertEqual(self.server.request("/")[2], b"<h1>index</h1>")
        self.assertEqual(self.server.request("/docs/")[2], b"nested")

    def test_percent_encoding_and_query(self):
        self.assertEqual(self.server.request("/a%20b.txt?x=1")[2], b"space")

    def test_file_bytes_survive_partial_socket_writes(self):
        status, headers, body = self.server.request("/binary.dat")
        self.assertEqual((status, body), (200, self.binary))
        self.assertEqual(int(headers["Content-Length"]), len(self.binary))

    def test_fragmented_request(self):
        with self.server.connect() as sock:
            for part in [b"GE", b"T /hello.txt HTTP/1.1\r", b"\nHost: local", b"host\r\n", b"\r\n"]:
                sock.sendall(part)
                time.sleep(0.005)
            self.assertTrue(self.server.receive(sock).endswith(b"hello boundary\n"))

    def test_write_half_close_still_gets_response(self):
        raw = self.server.raw(b"GET /hello.txt HTTP/1.1\r\nHost: x\r\n\r\n", half_close=True)
        self.assertIn(b"200 OK", raw)
        self.assertTrue(raw.endswith(b"hello boundary\n"))

    def test_incomplete_half_close_is_bad_request(self):
        self.assertIn(b"400 Bad Request", self.server.raw(b"GET /", half_close=True))

    def test_framing_ambiguities_are_rejected(self):
        headers = [b"Content-Length: 0\r\nTransfer-Encoding: chunked\r\n",
                   b"Content-Length: 0\r\nContent-Length: 0\r\n",
                   b"Host: another\r\n", b"Content-Length: 1\r\n", b" X: folded\r\n"]
        for extra in headers:
            with self.subTest(extra=extra):
                self.assertIn(b"400 Bad Request", self.server.raw(b"GET / HTTP/1.1\r\nHost: x\r\n" + extra + b"\r\n"))

    def test_chunked_and_upgrade_are_not_supported(self):
        for field in (b"Transfer-Encoding: chunked", b"Upgrade: websocket"):
            self.assertIn(b"501 Not Implemented", self.server.raw(b"GET / HTTP/1.1\r\nHost: x\r\n" + field + b"\r\n\r\n"))

    def test_oversized_headers(self):
        raw = self.server.raw(b"GET / HTTP/1.1\r\nHost: x\r\nX: " + b"x" * 18000 + b"\r\n\r\n")
        self.assertIn(b"431 Request Header Fields Too Large", raw)

    def test_traversal_dotfiles_symlinks_and_fifo(self):
        for target in ("/../outside.txt", "/%2e%2e/outside.txt", "/.env", "/escape.txt", "/escape-dir/outside.txt", "/fifo"):
            with self.subTest(target=target):
                status, _, body = self.server.request(target)
                self.assertEqual(status, 403)
                self.assertNotIn(b"PRIVATE_", body)
        self.assertEqual(self.server.request("/_health")[0], 200)

    def test_malformed_encoded_paths(self):
        for target in ("/%00", "/%0a", "/%ZZ", "/%5c", "//hello.txt"):
            with self.subTest(target=target):
                self.assertEqual(self.server.request(target)[0], 400)

    def test_concurrent_clients(self):
        with ThreadPoolExecutor(max_workers=24) as workers:
            results = list(workers.map(lambda _: self.server.request(), range(96)))
        self.assertTrue(all(status == 200 and body == b"hello boundary\n" for status, _, body in results))

    def test_disconnect_churn_does_not_reuse_stale_responses(self):
        for _ in range(80):
            with self.server.connect() as sock:
                sock.sendall(b"GET /binary.dat HTTP/1.1\r\nHost: x\r\n\r\n")
        # Disconnected clients can still occupy bounded file-work credits.
        # A slower sanitizer build may correctly reject new work until those
        # completions are consumed. Every response must belong to this request,
        # and admission must recover within a bounded interval.
        recovered = 0
        until = time.monotonic() + 3
        while recovered < 12 and time.monotonic() < until:
            status, headers, body = self.server.request()
            self.assertEqual(int(headers["Content-Length"]), len(body))
            if status == 503:
                self.assertEqual(body, b"Service Unavailable\n")
                time.sleep(0.01)
            else:
                self.assertEqual((status, body), (200, b"hello boundary\n"))
                recovered += 1
        self.assertEqual(recovered, 12, "file admission did not recover after disconnect churn")

    def test_metrics_are_local_aggregate_counters(self):
        data = json.loads(self.server.request("/_metrics")[2])
        self.assertEqual(set(data), {"accepted", "active", "responses_sent", "timeouts", "overload_rejections",
                                    "body_bytes_limit", "body_bytes_in_use", "body_bytes_peak", "body_rejections"})
        self.assertEqual(data["body_bytes_limit"], 64 * 1024 * 1024)
        self.assertLessEqual(data["body_bytes_in_use"], data["body_bytes_peak"])
        self.assertLessEqual(data["body_bytes_peak"], data["body_bytes_limit"])
        self.assertTrue(all(isinstance(x, int) and x >= 0 for x in data.values()))

    def test_descriptors_return_to_baseline_after_churn(self):
        with RunningServer(self.root) as server:
            server.request()
            descriptors = Path(f"/proc/{server.process.pid}/fd")
            baseline = len(list(descriptors.iterdir()))
            for _ in range(60):
                with server.connect() as sock:
                    sock.sendall(b"GET /binary.dat HTTP/1.1\r\nHost: x\r\n\r\n")
            until = time.monotonic() + 3
            while len(list(descriptors.iterdir())) > baseline and time.monotonic() < until:
                time.sleep(0.02)
            self.assertLessEqual(len(list(descriptors.iterdir())), baseline)

    def test_file_size_limit(self):
        with RunningServer(self.root, "--max-file-bytes", "128") as server:
            self.assertEqual(server.request("/binary.dat")[0], 413)
            self.assertEqual(server.request("/binary.dat", "HEAD")[0], 413)
            self.assertEqual(json.loads(server.request("/_metrics")[2])["body_rejections"], 0)
            self.assertEqual(server.request()[0], 200)

    def test_budget_at_capacity_and_after_disconnect(self):
        for spare in (0, 1):
            with self.subTest(spare=spare):
                self.check_body_budget(spare)

    def check_body_budget(self, spare):
        size = 8 * 1024 * 1024
        with tempfile.TemporaryDirectory() as root:
            with (Path(root) / "large.bin").open("wb") as f:
                f.truncate(size)
            (Path(root) / "tiny.txt").write_bytes(b"x")
            (Path(root) / "empty").touch()
            with RunningServer(root, "--max-file-bytes", str(size),
                               "--max-buffered-bytes", str(size + spare)) as server:
                def metrics():
                    return json.loads(server.request("/_metrics")[2])

                # Read just the start of the response. A small receive window
                # keeps the body in the reactor while the worker serves other files.
                with socket.socket() as slow:
                    slow.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 1024)
                    slow.settimeout(3)
                    slow.connect(("127.0.0.1", server.port))
                    slow.sendall(b"GET /large.bin HTTP/1.1\r\nHost: x\r\n\r\n")
                    self.assertEqual(slow.recv(12, socket.MSG_WAITALL), b"HTTP/1.1 200")
                    self.assertEqual(metrics()["body_bytes_in_use"], size)
                    status, _, body = server.request("/tiny.txt")
                    self.assertEqual((status, body), (200, b"x") if spare else (503, b"Service Unavailable\n"))
                    status, headers, body = server.request("/large.bin", "HEAD")
                    self.assertEqual((status, int(headers["Content-Length"]), body), (200, size, b""))
                    self.assertEqual(server.request("/empty")[0], 200)
                    self.assertEqual(server.request("/_health")[0], 200)
                    full = metrics()
                    self.assertEqual(full["body_rejections"], 1 - spare)
                    self.assertEqual(full["overload_rejections"], 1 - spare)
                    self.assertEqual(full["body_bytes_peak"], size + spare)
                    self.assertEqual(full["body_bytes_limit"], size + spare)
                    self.assertEqual(full["body_bytes_in_use"], size)
                until = time.monotonic() + 2
                while metrics()["body_bytes_in_use"] and time.monotonic() < until:
                    time.sleep(0.01)
                self.assertEqual(metrics()["body_bytes_in_use"], 0)
                self.assertEqual(server.request("/tiny.txt")[2], b"x")
                self.assertEqual(metrics()["body_bytes_in_use"], 0)

    def test_head_skips_body_reservation(self):
        with RunningServer(self.root) as server:
            response = server.request("/binary.dat", "HEAD")
            self.assertEqual(response[0], 200)
            self.assertEqual(int(response[1]["Content-Length"]), (self.root / "binary.dat").stat().st_size)
            self.assertEqual(response[2], b"")
            self.assertEqual(json.loads(server.request("/_metrics")[2])["body_bytes_peak"], 0)

    def test_slow_headers_have_absolute_deadline(self):
        with RunningServer(self.root, "--timeout-ms", "200") as server:
            with server.connect() as sock:
                sock.sendall(b"GET /")
                time.sleep(0.12)
                sock.sendall(b"h")
                time.sleep(0.15)
                self.assertEqual(server.receive(sock), b"")
            self.assertGreaterEqual(json.loads(server.request("/_metrics")[2])["timeouts"], 1)

    def test_slow_reader_releases_connection_after_deadline(self):
        with tempfile.TemporaryDirectory() as root:
            (Path(root) / "large.bin").write_bytes(b"x" * (8 * 1024 * 1024))
            with RunningServer(root, "--max-file-bytes", "16777216", "--timeout-ms", "200") as server:
                with server.connect() as sock:
                    sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 1024)
                    sock.sendall(b"GET /large.bin HTTP/1.1\r\nHost: x\r\n\r\n")
                    time.sleep(0.4)
                    data = json.loads(server.request("/_metrics")[2])
                    self.assertGreaterEqual(data["timeouts"], 1)
                    self.assertEqual(data["active"], 1)  # metrics request itself
                    self.assertEqual(data["body_bytes_in_use"], 0)
                    self.assertEqual(data["body_bytes_peak"], 8 * 1024 * 1024)

    def test_connection_cap_and_recovery(self):
        with RunningServer(self.root, "--max-connections", "2", "--timeout-ms", "200") as server:
            with server.connect() as first, server.connect() as second, server.connect() as extra:
                first.sendall(b"GET /")
                second.sendall(b"GET /")
                self.assertEqual(server.receive(extra), b"")
            time.sleep(0.1)
            self.assertEqual(server.request("/_health")[0], 200)

    def test_shutdown_drains_then_closes_idle_connections(self):
        server = RunningServer(self.root, "--timeout-ms", "5000", "--drain-ms", "150")
        with server.connect() as sock:
            sock.sendall(b"GET /")
            time.sleep(0.05)
            error = server.stop()
            self.assertIn("STOPPED", error)
            self.assertEqual(server.receive(sock), b"")

    def test_bad_configuration_and_symlink_root(self):
        for options in (["--threads", "0"], ["--port", "-1"], ["--bind", "not-an-ip"],
                        ["--max-buffered-bytes", "0"], ["--max-buffered-bytes", "1048575"],
                        ["--max-buffered-bytes", "4294967296"],
                        ["--root", str(self.root / "escape-dir")], ["--unknown", "1"]):
            with self.subTest(options=options):
                result = subprocess.run([str(BIN), "--root", str(self.root), *options], capture_output=True, timeout=4)
                self.assertEqual(result.returncode, 1)


if __name__ == "__main__":
    unittest.main()
