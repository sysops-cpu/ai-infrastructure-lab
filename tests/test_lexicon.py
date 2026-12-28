"""Verify the sealed, disjoint terminology follow-up using only anonymous records."""

import copy
import json
import sqlite3
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "experiments"))
import lexicon
import telecom_report as report


class FollowUp(unittest.TestCase):
    def setUp(self):
        self.raw = (ROOT / "docs/benchmarks/lexicon.json").read_text(encoding="utf8")
        self.data = json.loads(self.raw)
        self.payload = self.data["groups"]

    def test_rebuild_and_verify_no_raw_choices(self):
        self.assertEqual(self.data, lexicon.pack(self.payload))
        for key in ("localChoice", '"option ', '"question"', '"answer"', '"prompt"'):
            self.assertNotIn(key, self.raw)
        self.assertEqual(self.data["summary"]["candidate"]["n"], 136)
        self.assertEqual(self.data["summary"]["wilson95"], [0.829765, 0.94324])

    def test_independent_query_agrees_on_every_miss(self):
        query = (ROOT / "experiments/lexicon_audit.sql").read_text(encoding="utf8")
        conn = sqlite3.connect(":memory:")
        try:
            values = conn.execute(query, {"input": self.raw}).fetchone()
        finally:
            conn.close()
        self.assertEqual(values[:-1], (136, 0, 110, 99, 11, 99, 1500.649))
        self.assertEqual(
            [int(x) for x in values[-1].split(",")], self.data["summary"]["wrongRows"]
        )

    def test_one_additional_error_would_fail(self):
        rows = [row for burst in copy.deepcopy(self.payload) for row in burst["rows"]]
        self.assertTrue(report.measure(rows, "checked", 0.99)["passed"])
        item = next(r for r in rows if r["first"]["right"] and report.show(r, 0.99))
        item["first"]["right"] = item["second"]["right"] = False
        self.assertFalse(report.measure(rows, "checked", 0.99)["passed"])

    def test_unexpected_topic_or_layer_count_is_rejected(self):
        self.assertRaises(ValueError, lexicon.summarize, self.payload[:-1])
        invalid = copy.deepcopy(self.payload)
        invalid[6]["rows"][0]["topic"] = 1
        self.assertRaises(ValueError, lexicon.summarize, invalid)
        invalid = copy.deepcopy(self.payload)
        invalid[6]["layers"] = 28
        self.assertRaises(ValueError, lexicon.summarize, invalid)

    def test_cross_period_data_review(self):
        broad = json.loads(
            (ROOT / "docs/benchmarks/telecom.json").read_text(encoding="utf8")
        )
        report.verify(broad)
        self.assertNotEqual(broad["workload"], self.data["workload"])
        self.assertEqual(self.data["weights"], broad["weights"][1:])
        self.assertIsNone(broad["summary"]["choice"])
        self.assertTrue(self.data["summary"]["candidate"]["passed"])
