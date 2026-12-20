"""Report each recording separately, in the order it was collected."""
import argparse
import csv
import io
import json
from pathlib import Path

if __package__:
    from .benchmark import summary
    from .record_pairs import ORDER, ROOT
    from .streaks import analyze
else:
    from benchmark import summary
    from record_pairs import ORDER, ROOT
    from streaks import analyze

TRACES = ROOT / "docs/traces"
OUTPUT = TRACES / "bursts.csv"


def recordings():
    for c in (4, 24):
        yield "original", c, TRACES / f"c{c}.json"
    for i, pair in enumerate(ORDER, 1):
        for c in pair:
            yield str(i), c, TRACES / f"pairs/pair{i}-c{c}.json"


def report():
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(("pair", "clients", "misses", "bursts", "longest", "first_start",
                     "longest_tail", "few_bursts_tail", "longest_given_bursts_tail"))
    builds = {}
    for pair, count, path in recordings():
        trace = json.loads(path.read_text(encoding="utf-8"))
        r = analyze(trace, 10_000, with_bursts=True)
        digest = trace["binary_sha256"]
        if (trace["payload_bytes"] != 4096 or trace["concurrency"] != count
                or r["n"] != 1000 or trace["server_workers"] != 4
                or trace["server_max_pending"] != 128
                or summary(trace["samples"]["values"]) != trace["latency_ms"]
                or builds.setdefault(pair == "original", digest) != digest):
            raise ValueError(f"unexpected recording metadata at {path}")
        writer.writerow((pair, count, r["misses"], r["bursts"], r["longest"], r["first_start"],
                         r["reference"]["share"], r["few_bursts"]["share"], r["fixed_bursts"]["share"]))
    return out.getvalue()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    if parser.parse_args().check:
        if report() != OUTPUT.read_text(encoding="utf-8"):
            raise SystemExit("Regenerate docs/traces/bursts.csv")
        print("Matched both original recordings and six new pairs.")
    else:
        print(report(), end="")
