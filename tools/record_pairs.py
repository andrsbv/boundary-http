"""Record six alternating pairs on loopback, using one prebuilt binary."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
ORDER = ((4, 24), (24, 4)) * 3


def record(directory):
    """Write each result immediately. Stop on a failed run and keep earlier ones."""
    directory.mkdir(parents=True, exist_ok=False)
    digest = None
    for pair, clients in enumerate(ORDER, 1):
        for count in clients:
            report = subprocess.check_output([
                sys.executable, str(ROOT / "tools/benchmark.py"), "--samples",
                "--requests", "1000", "--bytes", "4096", "--concurrency", str(count),
            ], cwd=ROOT)
            run = json.loads(report)
            path = directory / f"pair{pair}-c{count}.json"
            path.write_text(json.dumps(run, separators=(",", ":")) + "\n", encoding="utf-8")
            if digest is not None and run["binary_sha256"] != digest:
                raise RuntimeError("binary changed during recording")
            digest = run["binary_sha256"]
            print(path.name, run["latency_ms"], flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="new output directory")
    record(parser.parse_args().directory)
