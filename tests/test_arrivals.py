"""Offline checks on traffic, public evidence and independent SQL reconstruction."""

import copy
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "experiments"))
import arrival_report as report
import verify


class Traffic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = verify.read("arrivals")

    def test_sql_and_python_reconstruct_all_rows(self):
        result = verify.arrival_check(self.data)
        self.assertEqual(result, self.data["summary"])
        self.assertEqual(sum(x["arrivals"] for x in result["rates"].values()), 544)
        self.assertEqual(sum(map(len, self.data["drills"].values())), 11)

    def test_reject_missing_arrivals_or_reversed_schedule(self):
        for mutate in (
            lambda d: d["blocks"].pop(),
            lambda d: d["blocks"].reverse(),
            lambda d: d["blocks"][3]["rows"].pop(),
            lambda d: d["drills"]["next"].clear(),
        ):
            d = copy.deepcopy(self.data)
            mutate(d)
            with self.assertRaises(ValueError):
                report.verify(d)

    def test_services_cannot_pass_by_rejecting_everything_quickly(self):
        denied = {
            "attempts": 0,
            "valid": 0,
            "arrival_us": 20,
            "decision_us": 35,
            "worker_us": None,
            "worker_result": None,
            "correct": None,
            "route": "overload",
        }
        answer = report.summarize([denied] * 136)
        self.assertFalse(answer["passed"])
        self.assertTrue(answer["checks"]["time"])
        self.assertIsNone(answer["shown_p95_us"])
        self.assertEqual(answer["infrastructure"], 136)

    def test_private_fields_cannot_appear_in_output(self):
        row = self.data["blocks"][0]["rows"][0]
        for name in [
            "question",
            "reference",
            "prediction",
            "key",
            "options",
            "message",
        ]:
            self.assertRaises(ValueError, report.validate, {**row, name: "forbidden"})

    def test_late_completion_or_missing_confirmation_cannot_be_shown(self):
        row = next(
            x for b in self.data["blocks"] for x in b["rows"] if x["route"] == "shown"
        )
        for update in [
            {"decision_us": 1850000},
            {"valid": 1},
            {"correct": None},
            {"attempts": 1},
            {"arrival_us": -1},
            {"worker_us": None},
            {"valid": True},
        ]:
            self.assertRaises(ValueError, report.validate, {**row, **update})

    def test_cannot_relax_an_earlier_rate_or_a_drill(self):
        d = copy.deepcopy(self.data)
        d["drills"]["stall"][0]["decision_us"] = 2010000
        result = report.pack(d["starts"], d["blocks"], d["drills"])["summary"]
        self.assertFalse(result["drills"]["stall"])
        self.assertIsNone(result["highest"])
        self.assertTrue(all(not v["eligible"] for v in result["rates"].values()))

    def test_signed_scenario_can_be_challenged_without_altering_records(self):
        data = verify.read("fleet")
        self.assertEqual(verify.fleet_check(data), 367)
        self.assertEqual(verify.try_offer(data, 367, False), (True, 1))
        self.assertEqual(verify.try_offer(data, 367, True), (False, 1))
        self.assertEqual(verify.try_offer(data, 378, False), (False, 9))
        data["windows"]["sizing"]["spans"][0][1] += 1
        self.assertRaises(ValueError, verify.fleet_check, data)
