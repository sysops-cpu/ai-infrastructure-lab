"""A bounded admission controller for a local two-pass model. Python 3.12, stdlib."""

from __future__ import annotations

import asyncio
import http.client
import math
import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from time import perf_counter_ns

CAPACITY = 4
DEADLINE_NS = 1_850_000_000
FLOOR = 0.99
MODEL = ("shown", "disagreement", "score")
FAULTS = ("transport", "invalid")
MANUAL = ("overload", "deadline", "suspended", *FAULTS)


@dataclass(frozen=True)
class Question:
    """The controller sees only the trainer-selected text and options, never a key."""

    text: str
    options: tuple[str, ...]


@dataclass(frozen=True)
class Prediction:
    index: int  # Mapped to the original option order
    score: float


@dataclass(frozen=True)
class Work:
    attempts: int
    valid: int
    finished: int
    outcome: str
    choice: int | None = field(default=None, repr=False)


@dataclass(frozen=True)
class Decision:
    scheduled: int
    received: int
    decided: int
    route: str
    suggestion: int | None = field(default=None, repr=False)
    _worker: asyncio.Future[Work] | None = field(default=None, repr=False)

    def observation(self, reference: int) -> dict:
        """Call after drain. Late work supplies diagnostics only, never a new decision."""
        w = self._worker.result() if self._worker is not None else None
        return {
            "arrival_us": (self.received - self.scheduled) // 1000,
            "decision_us": (self.decided - self.scheduled) // 1000,
            "route": self.route,
            "correct": self.suggestion == reference if self.route == "shown" else None,
            "attempts": w.attempts if w else 0,
            "valid": w.valid if w else 0,
            "worker_us": (w.finished - self.scheduled) // 1000 if w else None,
            "worker_result": w.outcome if w else None,
        }


class ReviewGate:
    """One event loop owns admission. Blocking model calls run on four workers.

    The model adapter must set finite I/O timeouts. Closing this controller drains
    outstanding calls. Only a fresh controller admits work after a backend fault.
    """

    def __init__(self, generate: Callable[[Question, bool], Prediction]):
        self._generate = generate
        self._pool = ThreadPoolExecutor(max_workers=CAPACITY)
        self._suspended = threading.Event()
        self._pending: set[asyncio.Future[Work]] = set()
        self._closed = False

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        self._closed = True
        try:
            await self.drain()
        finally:
            self._pool.shutdown(wait=True)

    async def drain(self):
        if self._pending:
            await asyncio.wait(self._pending.copy())

    def _pair(self, q: Question) -> Work:
        answers = []
        for rotated in (False, True):
            try:
                p = self._generate(q, rotated)
                if (
                    not isinstance(p, Prediction)
                    or type(p.index) is not int
                    or not 0 <= p.index < len(q.options)
                    or type(p.score) not in (int, float)
                    or not math.isfinite(p.score)
                    or not 0 <= p.score <= 1
                ):
                    raise ValueError("Invalid model reply")
                answers.append(p)
            except (OSError, http.client.HTTPException):
                fault = "transport"
            except (TypeError, ValueError, IndexError, KeyError, OverflowError):
                fault = "invalid"
            else:
                continue
            self._suspended.set()
            return Work(len(answers) + 1, len(answers), perf_counter_ns(), fault)

        first, second = answers
        if first.index != second.index:
            route = "disagreement"
        elif min(first.score, second.score) < FLOOR:
            route = "score"
        else:
            route = "shown"
        return Work(
            2, 2, perf_counter_ns(), route, first.index if route == "shown" else None
        )

    async def review(self, q: Question, scheduled: int | None = None) -> Decision:
        received = perf_counter_ns()
        if self._closed:
            raise RuntimeError("Controller closed")
        if scheduled is None:
            scheduled = received
        if type(scheduled) is not int or scheduled > received:
            raise ValueError("Arrival must be due")
        end = scheduled + DEADLINE_NS

        # No await between counting busy workers and reserving a new slot.
        if received >= end:
            return Decision(scheduled, received, perf_counter_ns(), "deadline")
        if self._suspended.is_set():
            return Decision(scheduled, received, perf_counter_ns(), "suspended")
        if len(self._pending) >= CAPACITY:
            return Decision(scheduled, received, perf_counter_ns(), "overload")
        future = asyncio.get_running_loop().run_in_executor(self._pool, self._pair, q)
        self._pending.add(future)
        future.add_done_callback(self._pending.discard)

        # Never cancel or recycle a busy worker when the caller stops waiting.
        await asyncio.wait({future}, timeout=max(0, end - perf_counter_ns()) / 1e9)
        done = perf_counter_ns()
        if done >= end or not future.done():
            return Decision(scheduled, received, done, "deadline", _worker=future)
        work = future.result()
        return Decision(scheduled, received, done, work.outcome, work.choice, future)
