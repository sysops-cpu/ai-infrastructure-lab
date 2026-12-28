"""Audit every timing record without loading the model."""

import csv
import json
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "experiments"))
import batching
import isolated


def saved(name):
    return json.loads((ROOT / f"results/{name}.json").read_text(encoding="utf8"))


def measurements():
    with (ROOT / "results/batches.csv").open(encoding="utf8") as fh:
        out = []
        for row in csv.DictReader(fh):
            out.append(
                {
                    k: (
                        v
                        if k == "ids"
                        else float(v)
                        if k == "max_cosine_delta"
                        else int(v)
                    )
                    for k, v in row.items()
                }
            )
        return out


class ServingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows = measurements()
        cls.info = saved("batching")["setup"]

    def test_replay_batch_audit(self):
        report = batching.summarize(self.rows, saved("drift"), self.info)
        self.assertEqual(report, saved("batching"))

    def test_paired_workloads_and_full_batches(self):
        ids = [
            c["id"]
            for name in ["cases", "challenge"]
            for c in json.loads(
                (ROOT / f"docs/benchmarks/{name}.json").read_text(encoding="utf8")
            )
        ]
        for epoch in range(self.info["blocks"]):
            for size in self.info["sizes"]:
                rows = [
                    r for r in self.rows if r["size"] == size and r["epoch"] == epoch
                ]
                self.assertTrue(
                    all(r["ns"] > 0 and len(r["ids"].split()) == size for r in rows)
                )
                trace = [key for r in rows for key in r["ids"].split()]
                self.assertEqual(trace, batching.order_for(epoch, ids))

    def test_drift_records_refer_to_the_exact_position(self):
        groups = {
            (r["epoch"], r["size"], r["batch"]): r["ids"].split() for r in self.rows
        }
        for error in saved("drift"):
            group = groups[error["epoch"], error["size"], error["batch"]]
            self.assertEqual(group[error["position"]], error["report"])

    def test_recompute_worker_stats_and_require_identical_policy(self):
        report = saved("isolated")
        self.assertEqual(isolated.summarize(report["trace"]), report["summary"])
        report["trace"][0]["changes"] = 1
        self.assertFalse(isolated.summarize(report["trace"])["eligible"])

    def test_masked_padding_does_not_enter_pooling(self):
        tokens = np.array([[[3.0, 4.0], [100.0, 0.0]], [[0.0, 1.0], [1.0, 0.0]]])
        mask = np.array([[1, 0], [1, 1]])
        out = batching.masked_mean(tokens, mask)
        np.testing.assert_allclose(out[0], [0.6, 0.8])
        np.testing.assert_allclose(out[1], [2**-0.5, 2**-0.5])
        with self.assertRaises(ValueError):
            batching.masked_mean(tokens, mask * 0)

    def test_partial_batch_is_an_error(self):
        with self.assertRaises(ValueError):
            list(batching.batches([1, 2, 3], 2))


if __name__ == "__main__":
    unittest.main()
