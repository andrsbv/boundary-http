"""Exact order reference for binary miss sequences, using only Python's standard library.

The counts condition on the number of misses. They do not require simulated
permutations. The caller chooses whether an exchangeable order makes sense.
"""
import argparse
from decimal import Decimal, localcontext
import json
from math import comb
from pathlib import Path

MAX_EXACT = 4096


def placements(n, misses, length):
    """Count placements with longest streak >= length, and all placements.

    There are n-misses+1 gaps around the on-time requests. Force a subset
    of j gaps to contain at least length misses, then apply inclusion-exclusion.
    Return unreduced counts so that the sample space is directly inspectable.
    """
    if not all(type(x) is int for x in (n, misses, length)) or not (
            1 <= n <= MAX_EXACT and 0 <= misses <= n and 0 <= length <= n):
        raise ValueError("need 1 <= n <= 4096 and integer misses and length in [0,n]")
    total = comb(n, misses)
    gaps = n-misses+1
    if length == 0 or (length-1)*gaps < misses:
        return total, total
    count = sum((-1)**(j+1) * comb(gaps, j) * comb(n-j*length, misses-j*length)
                for j in range(1, min(gaps, misses//length)+1))
    return count, total


def _share(hits, total, label):
    with localcontext() as ctx:
        ctx.prec = 12
        share = Decimal(hits)/Decimal(total)
    return {label: str(hits), "all": str(total), "share": str(share)}


def burst_counts(n, misses, bursts, length):
    """Return two exact (favorable, total) pairs.

    First count orders with at most this many bursts at fixed n and misses.
    Then keep the burst count fixed too and count those with a burst of
    length >= length. A burst is a maximal block of misses, including edges.
    """
    if not all(type(x) is int for x in (n, misses, bursts, length)) or not (
            1 <= n <= MAX_EXACT and 0 <= misses <= n and 0 <= length <= n and
            int(misses > 0) <= bursts <= min(misses, n-misses+1)):
        raise ValueError("invalid burst counts or n outside [1,4096]")
    if not misses:
        return (1, 1), (int(length == 0), 1)

    # Choose occupied gaps and a positive composition of the misses.
    gaps = n-misses+1
    ways = few = gaps
    for b in range(1, bursts):
        ways = ways * (gaps-b) * (misses-b) // (b*(b+1))
        few += ways
    total = comb(n, misses)
    if (length-1)*bursts < misses:
        return (few, total), (ways, ways)
    # All occupied gaps already contain one miss. Force j of them to
    # contain length-1 more each and include/exclude their intersections.
    excess = misses-bursts
    hits = sum((-1)**(j+1) * comb(bursts, j) *
               comb(misses-1-j*(length-1), bursts-1)
               for j in range(1, min(bursts, excess//(length-1))+1))
    return (few, total), (comb(gaps, bursts)*hits, ways)


def streaks(flags, *, with_bursts=False):
    """Summarize a nonempty iterable of booleans. True means a miss."""
    n = misses = bursts = current = longest = 0
    start = None
    for n, late in enumerate(flags, 1):
        if type(late) is not bool:
            raise ValueError("expected a sequence of booleans")
        bursts += late and current == 0
        misses += late
        current = current+1 if late else 0
        if current > longest:
            longest, start = current, n-current+1
    if not n:
        raise ValueError("empty sequence")
    gaps = n-misses+1
    result = dict(n=n, misses=misses, longest=longest, first_start=start,
                  minimum=(misses+gaps-1)//gaps, maximum=misses, reference=None)
    if with_bursts:
        result.update(bursts=bursts, few_bursts=None, fixed_bursts=None)
    if n <= MAX_EXACT:
        result["reference"] = _share(*placements(n, misses, longest), "at_least")
        if with_bursts:
            few, fixed = burst_counts(n, misses, bursts, longest)
            result.update(few_bursts=_share(*few, "at_most"),
                          fixed_bursts=_share(*fixed, "at_least"))
    return result


def analyze(trace, deadline_us, *, with_bursts=False):
    """Read the viewer's submission-ordered trace format. Ties are on time."""
    if type(deadline_us) is not int or not 0 <= deadline_us <= 60_000_000:
        raise ValueError("deadline must be an integer in [0, 60000000] µs")
    if not isinstance(trace, dict) or not isinstance(trace.get("samples"), dict):
        raise ValueError("expected a trace with samples")
    data = trace["samples"]
    times = data.get("values")
    if (data.get("schema") != "boundary-latency-v1" or data.get("unit") != "us"
            or data.get("order") != "submission" or not isinstance(times, list)
            or type(trace.get("requests")) is not int
            or not 1 <= len(times) <= 100_000 or len(times) != trace["requests"]
            or any(type(t) is not int or not 0 <= t <= 60_000_000 for t in times)):
        raise ValueError("expected 1–100000 integer microsecond samples in submission order")
    return dict(deadline_us=deadline_us, **streaks((t > deadline_us for t in times), with_bursts=with_bursts))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", nargs="+", type=Path)
    parser.add_argument("--us", default=10000, type=int, help="deadline in microseconds")
    parser.add_argument("--bursts", action="store_true",
                        help="separate burst frequency from the length given that frequency")
    args = parser.parse_args()
    try:
        rows = []
        for path in args.files:
            if path.stat().st_size > 4*1024*1024:
                raise ValueError("file exceeds 4 MiB")
            rows.append(analyze(json.loads(path.read_text(encoding="utf-8")), args.us, with_bursts=args.bursts))
    except (OSError, ValueError, RecursionError) as exc:
        parser.error(str(exc))
    print(json.dumps(rows, indent=2))


if __name__ == "__main__":
    main()
