import json
from pathlib import Path
import subprocess
import sys
import unittest

from tools.benchmark import summary

ROOT = Path(__file__).resolve().parents[1]


class BenchmarkTests(unittest.TestCase):
    def test_median_and_nearest_rank(self):
        self.assertEqual(summary([500]), {"p50": .5, "p95": .5, "max": .5})
        self.assertEqual(summary([101, 100])["p50"], .1005)
        self.assertEqual(summary(list(range(100, 0, -1)))["p95"], .095)
        with self.assertRaises(ValueError):
            summary([])

    def test_optional_samples_reconstruct_the_summary(self):
        command = [sys.executable, "tools/benchmark.py", "--requests", "31", "--concurrency", "3"]
        result = json.loads(subprocess.check_output(command + ["--samples"], cwd=ROOT))
        self.assertEqual(result["samples"]["order"], "submission")
        values = result["samples"]["values"]
        self.assertEqual(len(values), 31)
        self.assertTrue(all(type(x) is int and x >= 0 for x in values))
        self.assertEqual(summary(values), result["latency_ms"])
        small = json.loads(subprocess.check_output(command, cwd=ROOT))
        self.assertNotIn("samples", small)
