"""Regression tests for the streaming client and the decision based on all attempts."""

import hashlib
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "experiments"))
from audit_stream import audit
from stream_report import CONDITIONS, ORDERS, percentile, stats, summarize
from stream_serving import encode, parse_events, prompts


def sse(**fields):
    return b"data: " + json.dumps(fields).encode() + b"\n"


def final():
    return sse(
        content="",
        stop=True,
        stop_type="limit",
        tokens_evaluated=62,
        timings={"cache_n": 0, "predicted_n": 32},
    )


def trials():
    keys = list(prompts())
    for b, order in enumerate(ORDERS):
        for position, slots in enumerate(order):
            for condition in CONDITIONS:
                for i in range(12):
                    yield {
                        "block": b,
                        "slots": slots,
                        "condition": condition,
                        "note": keys[(i + b) % 12],
                        "position": position,
                        "group": i // 4 if condition == "burst" else i,
                        "ok": True,
                        "firstMs": 500,
                        "endMs": 3000,
                        "offsetMs": 0,
                        "generated": 32,
                        "cached": 0,
                        "promptTokens": 62,
                        "textDigest": hashlib.sha256(str(i).encode()).hexdigest(),
                    }


class TestPayload(unittest.TestCase):
    def test_greedy_fixed_output_without_prompt_cache(self):
        body = json.loads(encode("A fictional prompt"))
        self.assertEqual(body["n_predict"], 32)
        self.assertEqual(body["temperature"], 0)
        self.assertTrue(body["ignore_eos"])
        self.assertTrue(body["stream"])
        self.assertFalse(body["cache_prompt"])

    def test_first_content_excludes_empty_events_and_metadata(self):
        lines = [
            b": heartbeat",
            sse(content="", stop=False),
            b"\n",
            sse(content="A", stop=False),
            sse(content="B", stop=False),
            final(),
        ]
        timer = iter((1_000_000, 9_000_000, 10_000_000, 19_000_000))
        row = parse_events(lines, 0, timer.__next__)
        self.assertEqual(row["firstMs"], 9)
        self.assertEqual(row["endMs"], 19)
        self.assertEqual(row["textDigest"], hashlib.sha256(b"AB").hexdigest())

    def test_reject_empty_incomplete_and_interrupted_streams(self):
        first = sse(content="A", stop=False)
        for lines in (
            [first],
            [final()],
            [first, sse(error="timeout")],
            [first, sse(stop=True, stop_type="eos", timings={"predicted_n": 2})],
        ):
            with self.subTest(lines=lines), self.assertRaises(ValueError):
                parse_events(lines, 0)


class TestDecision(unittest.TestCase):
    def test_nearest_rank_p95_for_a_burst_population(self):
        self.assertEqual(percentile(range(72, 0, -1), 0.95), 69)
        self.assertIsNone(percentile([], 0.95))
        with self.assertRaises(ValueError):
            percentile([1, 2], 0)

    def test_concurrent_requests_count_group_wall_time_once(self):
        rows = list(trials())[12:16]
        for r in rows:
            r["endMs"] = 1000
        rows[1]["offsetMs"] = 10
        self.assertEqual(stats(rows)["tokensPerActiveSecond"], round(128 / 1.01, 2))
        self.assertEqual(stats(rows)["maxLaunchSkewMs"], 10)

    def test_threshold_is_inclusive_and_smallest_passing_setting_wins(self):
        rows = list(trials())
        result = summarize(rows, list(prompts()))
        self.assertEqual(len(rows), 432)
        self.assertEqual(result["selectedSlots"], 1)
        self.assertEqual(result["metrics"]["2"]["burst"]["passingBlocks"], 6)
        self.assertEqual(result["burstTextVsOneSlotSolo"]["4"]["different"], 0)

    def test_a_failed_attempt_disqualifies_its_setting_even_if_p95_passes(self):
        rows = list(trials())
        rows[0]["ok"] = False
        result = summarize(rows, list(prompts()))
        self.assertEqual(result["selectedSlots"], 2)
        self.assertEqual(result["metrics"]["1"]["solo"]["pooled"]["complete"], 71)

    def test_refuse_all_settings_if_a_common_limit_fails(self):
        rows = list(trials())
        for row in rows:
            if row["condition"] == "burst":
                row["firstMs"] = 501
        self.assertIsNone(summarize(rows, list(prompts()))["selectedSlots"])

    def test_missing_duplicate_cached_and_corrupt_trials_are_rejected(self):
        good = list(trials())
        variants = [good[:-1], good + [good[0]]]
        for key, value in [
            ("cached", 1),
            ("firstMs", 3100),
            ("generated", 7),
            ("promptTokens", 1024),
            ("endMs", float("inf")),
            ("position", 2),
            ("group", 8),
        ]:
            variants.append([{**good[0], key: value}, *good[1:]])
        for v in variants:
            with self.assertRaises(ValueError):
                summarize(v, list(prompts()))

    def test_sql_rebuilds_rates_and_percentiles_and_rejects_stale_numbers(self):
        rows = list(trials())
        for n, row in enumerate(rows):
            row["offsetMs"] = n % 4
            row["firstMs"] = n % 173 + 0.5
        rows[0]["ok"] = False
        record = {"rows": rows, "summary": summarize(rows, list(prompts()))}
        self.assertEqual(len(audit(json.dumps(record))), 6)
        record["summary"]["selectedSlots"] = 1
        with self.assertRaisesRegex(ValueError, "Incorrect selected"):
            audit(json.dumps(record))
        record["summary"]["selectedSlots"] = 2
        record["summary"]["metrics"]["4"]["solo"]["pooled"]["p95EndMs"] = 42
        with self.assertRaisesRegex(ValueError, "Pooled"):
            audit(json.dumps(record))

    def test_thread_sweep_holds_slots_and_recomputes_independently(self):
        rows = [{**r, "slots": 4, "batchThreads": 4 * r["slots"]} for r in trials()]
        record = {
            "variable": "batchThreads",
            "rows": rows,
            "summary": summarize(rows, list(prompts()), "batchThreads"),
        }
        self.assertEqual(record["summary"]["selectedBatchThreads"], 4)
        self.assertEqual(len(audit(json.dumps(record))), 6)
        rows[0]["slots"] = 2
        with self.assertRaisesRegex(ValueError, "four slots"):
            summarize(rows, list(prompts()), "batchThreads")

    def test_each_order_and_position_is_balanced(self):
        self.assertEqual(len(set(ORDERS)), 6)
        for i in range(3):
            self.assertEqual(sorted(o[i] for o in ORDERS), [1, 1, 2, 2, 4, 4])
