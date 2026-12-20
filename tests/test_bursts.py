"""Compare frequency and conditional length tails to independent binary censuses."""
from collections import Counter
import itertools
import json
from math import comb
import unittest

from tools.burst_study import OUTPUT, recordings, report
from tools.streaks import analyze, burst_counts, placements, streaks


class BurstTests(unittest.TestCase):
    def test_every_order(self):
        for n in range(1, 13):
            census = Counter()
            for bits in itertools.product("01", repeat=n):
                word = "".join(bits)
                runs = [len(block) for block in word.split("0") if block]
                m, b, longest = word.count("1"), len(runs), max(runs, default=0)
                census[m, b, longest] += 1
                result = streaks((x == "1" for x in bits), with_bursts=True)
                self.assertEqual((result["bursts"], result["longest"]), (b, longest))
            for m, b in sorted({(m, b) for m, b, _ in census}):
                few = sum(v for (k, count, _), v in census.items() if m == k and count <= b)
                total = sum(census[m, b, k] for k in range(n+1))
                for length in range(n+1):
                    hits = sum(census[m, b, k] for k in range(length, n+1))
                    self.assertEqual(burst_counts(n, m, b, length),
                                     ((few, comb(n, m)), (hits, total)))

    def test_recover_unconditional_tail(self):
        for _, _, path in recordings():
            row = analyze(json.loads(path.read_text()), 10000, with_bursts=True)
            n, m, length = row["n"], row["misses"], row["longest"]
            hits = total = 0
            # Sum disjoint slices of the original order space.
            for b in range(int(m > 0), min(n-m+1, m)+1):
                _, (k, t) = burst_counts(n, m, b, length)
                hits += k
                total += t
            self.assertEqual((hits, total), placements(n, m, length))
        self.assertEqual(report(), OUTPUT.read_text())

    def test_edges_and_limits(self):
        # 11100, 01110, 00111 have one burst. Of the six orders with
        # two bursts all have longest 2. One order has three bursts.
        self.assertEqual(burst_counts(5, 3, 2, 2), ((9, 10), (6, 6)))
        self.assertEqual(burst_counts(5, 3, 2, 3), ((9, 10), (0, 6)))
        self.assertEqual(burst_counts(5, 0, 0, 0), ((1, 1), (1, 1)))
        self.assertEqual(burst_counts(4096, 4096, 1, 4096), ((1, 1), (1, 1)))
        large = streaks([True, False]*2049, with_bursts=True)
        self.assertEqual(large["bursts"], 2049)
        self.assertIsNone(large["fixed_bursts"])
        self.assertIsNone(large["few_bursts"])
        for args in ((2, 0, 1, 0), (2, 1, 0, 1), (2, 1, 1, 3),
                     (3, 3, 2, 1), (2, 1, True, 1), (4097, 2, 1, 1)):
            with self.assertRaises(ValueError):
                burst_counts(*args)
