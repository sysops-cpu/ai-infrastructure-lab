"""Admission, cancellation and late answers, with no network or model required."""

import asyncio
import sys
import threading
import unittest
from pathlib import Path
from time import perf_counter_ns as now
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "experiments"))
from review_gate import DEADLINE_NS, Prediction, Question, ReviewGate

Q = Question("Pick a test option", ("A", "B", "C", "D"))
YES = Prediction(1, 0.99)


class Review(unittest.IsolatedAsyncioTestCase):
    async def test_exact_floor_and_rotation(self):
        called = []

        def model(q, rotate):
            self.assertFalse(hasattr(q, "key"))
            called.append(rotate)
            return YES

        async with ReviewGate(model) as gate:
            d = await gate.review(Q)
            self.assertEqual(called, [False, True])
            self.assertEqual((d.route, d.suggestion), ("shown", 1))
            self.assertFalse(d.observation(0)["correct"])
            self.assertNotIn("suggestion", d.observation(0))

    async def test_low_confidence_or_disagreement_hides_both_options(self):
        for a, b, why in (
            (YES, Prediction(2, 1), "disagreement"),
            (Prediction(1, 0.989999), YES, "score"),
            (YES, Prediction(1, 0.989999), "score"),
        ):
            async with ReviewGate(lambda _, r, b=b, a=a: b if r else a) as gate:
                d = await gate.review(Q)
                self.assertEqual(d.route, why)
                self.assertIsNone(d.suggestion)
                self.assertIsNone(d.observation(0)["correct"])

    async def test_failure_between_calls_suspends_followup(self):
        def broken(_, rotated):
            if rotated:
                raise ConnectionResetError
            return YES

        async with ReviewGate(broken) as gate:
            first = await gate.review(Q)
            self.assertIsNone(first.suggestion)
            self.assertEqual(first.route, "transport")
            self.assertEqual(first.observation(1)["valid"], 1)
            second = await gate.review(Q)
            self.assertEqual(second.route, "suspended")
            self.assertEqual(second.observation(1)["attempts"], 0)
        async with ReviewGate(lambda *_: YES) as recovered:
            self.assertEqual((await recovered.review(Q)).route, "shown")

    async def test_malformed_outputs_fail_closed(self):
        for invalid in (
            Prediction(6, 1),
            Prediction(True, 1),
            Prediction(0, 1.1),
            Prediction(1, float("nan")),
            Prediction(0, -1),
            None,
        ):
            async with ReviewGate(lambda *_, invalid=invalid: invalid) as gate:
                d = await gate.review(Q)
                self.assertEqual(d.route, "invalid")
                self.assertIsNone(d.suggestion)
                self.assertEqual((await gate.review(Q)).route, "suspended")

    async def test_overdue_arrival_never_calls_model(self):
        async with ReviewGate(lambda *_: self.fail()) as gate:
            d = await gate.review(Q, now() - DEADLINE_NS)
            self.assertEqual(d.route, "deadline")
            self.assertEqual(d.observation(0)["attempts"], 0)
            with self.assertRaises(ValueError):
                await gate.review(Q, now() + 1_000_000_000)

    async def test_four_late_workers_keep_slots_and_cannot_revise_decision(self):
        release = threading.Event()

        def slow(*_):
            release.wait(timeout=5)
            return YES

        with patch("review_gate.DEADLINE_NS", 60_000_000):
            async with ReviewGate(slow) as gate:
                try:
                    results = await asyncio.gather(*(gate.review(Q) for _ in range(4)))
                    self.assertEqual([r.route for r in results], ["deadline"] * 4)
                    self.assertEqual((await gate.review(Q)).route, "overload")
                finally:
                    release.set()
                await gate.drain()
                for r in results:
                    self.assertIsNone(r.suggestion)
                    self.assertEqual(r.observation(1)["worker_result"], "shown")
                    self.assertIsNone(r.observation(1)["correct"])
                self.assertEqual((await gate.review(Q)).route, "shown")

    async def test_serial_expiry_never_sends_waiting_items(self):
        count = []
        release = threading.Event()

        def hold(_, rotated):
            count.append(rotated)
            if rotated:
                release.wait(timeout=4)
            return YES

        with patch("review_gate.DEADLINE_NS", 70_000_000):
            async with ReviewGate(hold, serial=True) as gate:
                try:
                    rows = await asyncio.gather(*(gate.review(Q) for _ in range(4)))
                    self.assertEqual((await gate.review(Q)).route, "overload")
                finally:
                    release.set()
                await gate.drain()
                self.assertEqual(count, [False, True])
                self.assertTrue(all(r.suggestion is None for r in rows))
                self.assertEqual(
                    [r.observation(1)["attempts"] for r in rows], [2, 0, 0, 0]
                )

    async def test_serial_process_loss_blocks_queued_work(self):
        count = []

        def fault(_, rotated):
            count.append(rotated)
            if rotated:
                raise BrokenPipeError
            return YES

        async with ReviewGate(fault, serial=True) as gate:
            rows = await asyncio.gather(*(gate.review(Q) for _ in range(4)))
            self.assertEqual(count, [False, True])
            self.assertEqual([r.route for r in rows], ["transport"] + ["suspended"] * 3)
            self.assertTrue(all(r.suggestion is None for r in rows))

    async def test_cancelling_clients_cannot_overbook_running_workers(self):
        release = threading.Event()
        entered = threading.Barrier(5, timeout=5)

        def slow(_, rotated):
            if not rotated:
                entered.wait()
                release.wait(timeout=5)
            return YES

        async with ReviewGate(slow) as gate:
            clients = [asyncio.create_task(gate.review(Q)) for _ in range(4)]
            try:
                await asyncio.to_thread(entered.wait)
                for c in clients:
                    c.cancel()
                await asyncio.gather(*clients, return_exceptions=True)
                self.assertEqual((await gate.review(Q)).route, "overload")
            finally:
                release.set()
        with self.assertRaises(RuntimeError):
            await gate.review(Q)


if __name__ == "__main__":
    unittest.main()
