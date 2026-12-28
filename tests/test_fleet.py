"""Unit, adversarial and trace reconstruction tests for capacity exposure."""

import json
import random
import sys
import unittest
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "experiments"))
import audit_fleet as audit
import fleet as f


def event(t, node="one", kind="GPU", start=True):
    return {
        "event_time": t,
        "node_id": node,
        "event_type": "fault_start" if start else "fault_end",
        "fault_type": {"Level": "Fixture", "Class": kind, "Desc": kind},
    }


def finish(t, node="one", kind="GPU"):
    return event(t, node, kind, False)


class TestFleet(unittest.TestCase):
    def test_two_fault_types_on_one_node_do_not_double_count(self):
        src = [event(0), event(1, kind="NIC"), finish(2), finish(3, kind="NIC")]
        self.assertEqual(f.timeline(src), [[0, 30000, 1]])

    def test_simultaneous_replacement_does_not_create_downtime(self):
        src = [event(0), event(1, "two"), finish(1), finish(2, "two")]
        self.assertEqual(f.timeline(src), [[0, 20000, 1]])
        self.assertEqual(f.timeline([src[0], src[2], src[1], src[3]]), f.timeline(src))

    def test_carry_at_split_and_adjacent_breaches(self):
        spans = f.timeline([event(0), event(1, "two"), finish(2), finish(3, "two")])
        out = f.exposure(f.clip(spans, 5000, 25000), 0)
        self.assertEqual(
            (out["breach"], out["shortfall"], out["longest"], out["episodes"]),
            (20000, 30000, 20000, 1),
        )

    def test_inclusive_999_and_just_over(self):
        for n in [0, 1, 2, 1000]:
            spans = [[0, n, 2], [n, 1000, 1]]
            self.assertEqual(f.exposure(spans, 1)["pass"], n <= 1)
            self.assertEqual(f.observed(spans), 1 if n <= 1 else 2)

    def test_rejects_bad_sources(self):
        for src in (
            [],
            [event(0)],
            [finish(0), event(1)],
            [event(0), event(1), finish(2)],
            [event(2), finish(1)],
            [event(0), finish(1, kind="NIC")],
        ):
            with self.assertRaises(ValueError):
                f.timeline(src)
        for t in [Decimal("2.99991"), -1, Decimal("Infinity")]:
            with self.assertRaises(ValueError):
                f.tick(t)

    def test_rejects_extrapolation(self):
        with self.assertRaises(ValueError):
            f.clip([[10, 15, 2]], 9, 13)

    def test_extremes_and_exact_binomial(self):
        self.assertEqual(f.independent([[0, 1, 0]], 5), 0)
        self.assertEqual(f.independent([[0, 1, 5]], 5), 5)
        self.assertEqual(f.independent([[0, 999, 0], [999, 1000, 1]], 1), 0)
        self.assertEqual(f.independent([[0, 998, 0], [998, 1000, 1]], 1), 1)

    def test_weekly_can_fail_while_pooled_passes(self):
        spans = [[0, 71, 5], [71, 140000, 0]]
        report = f.weekly(spans, 4)
        self.assertTrue(report["pass"])
        self.assertEqual(report["badWeeks"], 1)
        self.assertEqual(report["rest"], 0)

    def test_removal_keeps_horizon_and_affected_nodes(self):
        events = [event(0), event(1, kind="NIC"), finish(2, kind="NIC"), finish(3)]
        self.assertEqual(
            f.remove_class(events, "GPU"),
            [[0, 10000, 0], [10000, 20000, 1], [20000, 30000, 0]],
        )
        self.assertEqual(f.remove_class([event(0), finish(1)], "GPU"), [[0, 10000, 0]])

    def test_fuzz_occupancy_matches_literal_sets(self):
        rng = random.Random(55)
        for _ in range(50):
            src = []
            expected = [set() for _ in range(81)]
            for i in range(15):
                for k in ("GPU", "cable", "NIC"):
                    a, b = sorted(rng.sample(range(81), 2))
                    src.extend([event(a / 10000, i, k), finish(b / 10000, i, k)])
                    for t in range(a, b):
                        expected[t].add(i)
            spans = f.timeline(sorted(src, key=lambda e: e["event_time"]))
            for a, b, n in spans:
                self.assertTrue(all(len(expected[t]) == n for t in range(a, b)))

    def test_sql_counts_active_nodes_and_carries_prior_fault(self):
        events = [
            event(3),
            event(4, kind="NIC"),
            event(4.5, "two"),
            finish(5, "two"),
            finish(6, kind="NIC"),
            finish(348),
        ]
        rows = audit.rebuild(json.dumps(events))
        self.assertEqual(rows[0], (40000, 45000, 1))
        self.assertEqual(rows[1], (45000, 50000, 2))
        self.assertEqual(rows[-1], (3400000, 3470000, 1))

    def test_fixed_replay_and_exploratory_bounds(self):
        data = json.loads(
            (ROOT / "docs/benchmarks/fleet.json").read_text(encoding="utf8")
        )
        self.assertEqual(data["offer"], 367)
        self.assertEqual(data["proposals"], [4, 22, 33])
        self.assertEqual(sum(x["starts"] for x in data["exploratory"]), 584)
        for window, w in data["windows"].items():
            self.assertEqual(f.observed(w["spans"]), w["observed"])
            for r, report in zip(data["proposals"], w["reports"], strict=True):
                self.assertEqual(f.weekly(w["spans"], r), report)
            for row in data["exploratory"]:
                self.assertLessEqual(row[window], w["reports"][1]["breach"])
