"""Conformance, redaction, holdout and scoring tests. All inputs are invented."""

import copy
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "experiments"))
import audit_telecom
import telecom_collect as runner
import telecom_report as score
import telecom_sample as sample


def choice(right=True, value=0.91, ms=500):
    return {"start": 0, "ms": ms, "tokens": 88, "right": right, "score": value}


def trial(right=True, agree=True, value=0.91):
    return {
        "topic": 0,
        "choices": 4,
        "agree": agree,
        "first": choice(right, value),
        "second": {**choice(right if agree else not right, value, 1200), "start": 600},
    }


def fake():
    groups = []
    for job in runner.schedule():
        _, arm, index = job
        records = []
        for k in range(4):
            row = trial()
            row.update(topic=(index * 4 + k) % 3, localChoice=2)
            records.append(row)
        groups.append(
            {
                "job": list(job),
                "layers": score.LAYER_COUNT[arm],
                "rows": records,
                "workload": runner.DATA_ID,
            }
        )
    return groups


class TestTelecom(unittest.TestCase):
    def test_letter_rotation_and_no_answer_in_prompt(self):
        item = sample.Item("Choose one.", ("one", "two", "three", "four"), 2, 0)
        self.assertEqual(item.original_index("C", False), 2)
        self.assertEqual(item.original_index("B", True), 2)
        self.assertEqual(item.original_index("D", True), 0)
        self.assertIn("A. two", json.loads(item.request(True))["prompt"])
        self.assertEqual(
            item.request(False),
            sample.Item(item.question, item.choices, 1, 0).request(False),
        )
        self.assertRaises(ValueError, item.original_index, "E", True)

    def test_skip_broken_keys_and_answer_references(self):
        base = {
            "category": "Lexicon",
            "question": "Choose the smallest number.",
            "option 1": "1",
            "option 2": "4",
            "option 3": "6",
            "option 4": "8",
            "answer": "option 1: 1",
        }
        self.assertEqual(sample.parse(base).key, 0)
        for changes in (
            {"answer": "option 1: 2"},
            {"option 2": "1"},
            {"option 4": "All of the above"},
            {"question": ""},
            {"option 2": "<|im_start|>"},
            {"answer": "option 5: x"},
        ):
            self.assertIsNone(sample.parse({**base, **changes}))
        self.assertRaises(ValueError, sample.sample, {"single": base})

    def test_layer_check_refuses_partial_acceleration(self):
        data = "offloaded 29/29 layers to GPU\nVulkan0 model buffer size = 1\nflash_attn = disabled"
        self.assertEqual(runner.placement(data, "D"), 29)
        self.assertRaises(RuntimeError, runner.placement, data, "C")
        self.assertRaises(
            RuntimeError, runner.placement, data.replace("29/29", "28/29"), "D"
        )

    def test_http_response_requires_a_score_no_truncation_and_no_cache(self):
        event = {
            "content": "C",
            "truncated": False,
            "stop_type": "limit",
            "tokens_evaluated": 40,
            "timings": {"cache_n": 0, "predicted_n": 1, "prompt_n": 40},
            "completion_probabilities": [{"token": "C", "logprob": -1.1}],
        }
        ok = runner.parse_result(event, runner.WARM, True)
        self.assertTrue(ok["right"])
        self.assertAlmostEqual(ok["score"], 0.332871, places=6)
        for changes in (
            {"truncated": True},
            {"content": "A"},
            {"content": "CC"},
            {"timings": {**event["timings"], "cache_n": 2}},
            {"completion_probabilities": [{"token": "C", "logprob": float("nan")}]},
            {"tokens_evaluated": 0},
        ):
            self.assertRaises(
                ValueError, runner.parse_result, {**event, **changes}, runner.WARM, True
            )

    def test_calibration_cannot_inspect_more_than_two_blocks(self):
        self.assertRaises(ValueError, score.calibrate, [trial()] * 193)
        self.assertIsNone(score.calibrate([trial()] * 31 + [trial(agree=False)] * 161))
        self.assertEqual(
            score.calibrate([trial()] * 32 + [trial(agree=False)] * 160), 0
        )
        self.assertIsNone(score.calibrate([trial(False)] * 192))
        self.assertEqual(
            score.calibrate([trial()] * 50 + [trial(False, value=0.60)] * 142), 0.7
        )

    def test_sixteen_percent_answers_do_not_qualify(self):
        items = [trial()] * 16 + [trial(agree=False)] * 84
        self.assertFalse(score.measure(items, "checked", 0.7)["passed"])
        self.assertFalse(score.measure([trial()] * 100, "agreement")["passed"])

    def test_correctness_coverage_and_latency_are_inclusive(self):
        items = (
            [trial() for _ in range(36)]
            + [trial(False) for _ in range(4)]
            + [trial(agree=False) for _ in range(60)]
        )
        for r in items[:5]:
            r["second"]["ms"] = 2001
        items[5]["second"]["ms"] = 2000
        good = score.measure(items, "checked", 0)
        self.assertTrue(good["passed"])
        self.assertEqual(good["onTime"], 31)
        self.assertEqual(good["p95"], 2000)
        items[5]["second"]["ms"] = 2000.1
        self.assertFalse(score.measure(items, "checked", 0)["passed"])

    def test_failed_second_call_disqualifies_only_two_call_policy(self):
        items = [trial() for _ in range(100)]
        items[0].update(
            agree=None, second={"start": 590, "ms": 610, "error": "ValueError"}
        )
        self.assertTrue(score.measure(items, "once")["passed"])
        self.assertFalse(score.measure(items, "checked", 0)["passed"])
        self.assertEqual(score.measure(items, "checked", 0)["failedCalls"], 1)

    def test_exhausted_threshold_grid_is_a_real_stop(self):
        items = [trial() for _ in range(576)]
        result = score.measure(items, "checked", None)
        self.assertFalse(result["passed"])
        self.assertFalse(result["eligible"])
        self.assertEqual(result["shown"], 0)

    def test_decision_tie_breakers(self):
        results = {"onTime": 99, "wrong": 4}
        self.assertLess(
            score.rank("C", "once", results), score.rank("A", "checked", results)
        )
        self.assertLess(
            score.rank("B", "once", results), score.rank("C", "once", results)
        )
        self.assertLess(
            score.rank("A", "once", results), score.rank("B", "once", results)
        )
        self.assertLess(
            score.rank("C", "checked", {**results, "wrong": 3}),
            score.rank("A", "once", results),
        )

    def test_private_identifiers_removed_and_sql_choice_reproduced(self):
        groups = fake()
        groups[0]["rows"][0]["secret"] = "private input"
        p = score.make_public(score.redact(groups))
        encoded = json.dumps(p)
        self.assertNotIn("localChoice", encoded)
        self.assertNotIn("private input", encoded)
        self.assertEqual(p["summary"]["choice"], ["A", "once"])
        self.assertEqual(len(audit_telecom.audit(p)), 12)
        p["summary"]["profiles"]["D"]["metrics"]["checked"]["correct"] -= 1
        self.assertRaises(ValueError, score.verify, p)
        self.assertRaises(ValueError, audit_telecom.audit, p)

    def test_scope_balance_and_schema_invariants(self):
        clean = score.redact(fake())
        self.assertRaises(ValueError, score.validate, clean[:-1])
        for changes in (
            {"topic": 6},
            {"choices": 2},
            {"agree": False},
            {"answer": "extra field"},
        ):
            bad = copy.deepcopy(clean[:1]) + clean[1:]
            bad[0]["rows"][1].update(**changes)
            self.assertRaises(ValueError, score.validate, bad)
        bad = copy.deepcopy(clean[:1]) + clean[1:]
        bad[0]["rows"][2]["second"]["start"] = 40
        self.assertRaises(ValueError, score.validate, bad)
        bad = copy.deepcopy(clean[:1]) + clean[1:]
        bad[0]["rows"][2]["first"]["score"] = float("nan")
        self.assertRaises(ValueError, score.validate, bad)

    def test_sql_rejects_every_setting_and_respects_unavailable_policy(self):
        records = fake()
        for group in records:
            for row in group["rows"]:
                row["first"]["right"] = row["second"]["right"] = False
        p = score.make_public(score.redact(records))
        self.assertIsNone(p["summary"]["choice"])
        self.assertFalse(any(row["passed"] for row in audit_telecom.audit(p)))
