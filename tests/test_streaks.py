import itertools
import json
from math import comb
from pathlib import Path
import unittest

from tools.streaks import analyze, placements, streaks

TRACES = Path(__file__).parents[1] / "docs/traces"


def count_by_gaps(n, misses, length):
    """Independent DP. Add each gap and slide a window of allowed counts."""
    if length == 0:
        return comb(n, misses)
    counts = [1] + [0]*misses
    for _ in range(n-misses+1):
        row = []
        active = 0
        for j in range(misses+1):
            active += counts[j]
            if j >= length:
                active -= counts[j-length]
            row.append(active)
        counts = row
    return comb(n, misses) - counts[misses]


class StreakTests(unittest.TestCase):
    def test_brute_force(self):
        for n in range(1, 13):
            hist = [[0]*(n+1) for _ in range(n+1)]
            for flags in itertools.product((False, True), repeat=n):
                groups = "".join("1" if x else "0" for x in flags).split("0")
                length = max(map(len, groups))
                hist[sum(flags)][length] += 1
                self.assertEqual(streaks(flags)["longest"], length)
            for m, row in enumerate(hist):
                for length in range(n+1):
                    self.assertEqual(placements(n, m, length), (sum(row[length:]), sum(row)))

    def test_both_recordings(self):
        reports = []
        for clients in [4, 24]:
            trace = json.loads((TRACES / f"c{clients}.json").read_text())
            result = analyze(trace, 10_000)
            reports.append(result)
            ref = result["reference"]
            n, m, length = result["n"], result["misses"], result["longest"]
            self.assertEqual(int(ref["at_least"]), count_by_gaps(n, m, length))
            self.assertEqual(int(ref["all"]), comb(n, m))
            trace["samples"]["values"].reverse()
            reverse = analyze(trace, 10_000)
            self.assertEqual(reverse["longest"], length)
            self.assertEqual(reverse["reference"], ref)
        self.assertEqual(reports, json.loads((TRACES / "order-10000.json").read_text()))

    def test_order_limits_and_ties(self):
        trace = json.loads((TRACES / "c4.json").read_text())
        trace["samples"]["values"] = [10, 11, 11, 10, 15, 16]
        trace["requests"] = 6
        row = analyze(trace, 10)
        self.assertEqual((row["misses"], row["longest"], row["first_start"]), (4, 2, 2))
        self.assertEqual(streaks([False]*5)["first_start"], None)
        self.assertEqual(streaks([True]*5)["reference"]["share"], "1")
        self.assertIsNone(streaks([True]*4097)["reference"])
        trace["samples"]["order"] = "completion"
        with self.assertRaises(ValueError):
            analyze(trace, 10)
        for values in ([], ["late"], [None], [0, 1], [1.]):
            with self.assertRaises(ValueError):
                streaks(values)
        for args in ((0, 0, 0), (2, 3, 0), (1, 0, -1), (2, True, 1), (4097, 1, 1)):
            with self.assertRaises(ValueError):
                placements(*args)
