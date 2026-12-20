"""Build the standalone latency viewer from two checked-in local runs."""
import argparse
import base64
import hashlib
import json
from pathlib import Path

from benchmark import summary

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "tools/viewer"


def build():
    recordings = []
    for clients in (4, 24):
        file = ROOT / f"docs/traces/c{clients}.json"
        run = json.loads(file.read_text(encoding="utf-8"))
        assert run["concurrency"] == clients and run["payload_bytes"] == 4096
        times = run["samples"]["values"]
        assert len(times) == run["requests"] == 1000 and summary(times) == run["latency_ms"]
        recordings.append(run)
    assert recordings[0]["binary_sha256"] == recordings[1]["binary_sha256"]
    pairs = [recordings]
    digest = None
    for i in range(1, 7):
        rows = []
        for clients in (4, 24):
            path = ROOT / f"docs/traces/pairs/pair{i}-c{clients}.json"
            run = json.loads(path.read_text(encoding="utf-8"))
            if digest is None:
                digest = run["binary_sha256"]
            if (run["binary_sha256"] != digest or run["concurrency"] != clients
                    or run["payload_bytes"] != 4096 or run["requests"] != 1000
                    or summary(run["samples"]["values"]) != run["latency_ms"]):
                raise ValueError(f"unexpected run metadata at {path}")
            rows.append(run)
        pairs.append(rows)
    data = json.dumps(pairs, separators=(",", ":"), ensure_ascii=True).replace("<", r"\u003c")
    js = ((ASSETS / "stats.js").read_text(encoding="utf-8")
          + "const pairs = " + data + ";\n" + (ASSETS / "app.js").read_text(encoding="utf-8"))
    digest = base64.b64encode(hashlib.sha256(js.encode()).digest()).decode()
    return ((ASSETS / "index.html").read_text(encoding="utf-8")
            .replace("@@HASH@@", digest)
            .replace("@@STYLE@@", (ASSETS / "type.css").read_text(encoding="utf-8") + "\n" + (ASSETS / "style.css").read_text(encoding="utf-8"))
            .replace("@@SCRIPT@@", js))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    page = ROOT / "docs/latency.html"
    expected = build()
    if args.check:
        if page.read_text(encoding="utf-8") != expected:
            raise SystemExit("Regenerate with python3 tools/build_viewer.py")
        print("Verified all seven pairs and the standalone viewer.")
    else:
        page.write_text(expected, encoding="utf-8")
