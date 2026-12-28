"""Timed local arrivals, deliberate delay, process loss and explicit recovery."""

from __future__ import annotations

import argparse
import asyncio
import http.client
import json
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path
from time import perf_counter_ns as now

import lexicon
import telecom_collect as runner
from arrival_report import ORDERS, SIZE, pack
from review_gate import Prediction, Question, ReviewGate
from telecom_sample import Item


class LocalModel:
    """Only the collector knows how to contact its own authenticated child process."""

    def __init__(self, endpoint):
        self.port, self.headers = endpoint
        self.hold = False
        self.stopped = False
        self.after_send = None

    def __call__(self, q, rotate):
        if self.stopped:
            raise OSError("No active backend")
        # Adapter reuses the original prompt and score parser with no reference label.
        item = Item(q.text, q.options, -1, 0)
        client = http.client.HTTPConnection(runner.HOST, self.port, timeout=10)
        try:
            client.request("POST", "/completion", item.request(rotate), self.headers)
            if rotate and self.after_send:
                self.stopped = True
                self.after_send()
            response = client.getresponse()
            if response.status != 200:
                raise OSError("Model unavailable")
            raw = response.read(131073)
            if len(raw) > 131072:
                raise ValueError("Unexpected reply size")
            payload = json.loads(raw)
            parsed = runner.parse_result(payload, item, rotate)
        finally:
            client.close()
        if rotate and self.hold:
            time.sleep(2.2)
        return Prediction(parsed["choice"], parsed["score"])


def start(stack, args):
    begin = now()
    endpoint, layers = stack.enter_context(runner.engine(args.server, args.large, "D"))
    loaded = now()
    with ThreadPoolExecutor(max_workers=4) as pool:
        warm = runner.pair(pool, endpoint, [runner.WARM] * 4)
    if any(r["agree"] is None for r in warm):
        raise RuntimeError("Warm-up failed")
    return LocalModel(endpoint), {
        "layers": layers,
        "startup_us": (loaded - begin) // 1000,
        "warmup_us": (now() - loaded) // 1000,
    }


async def due(gate, item, at):
    while (delay := at - now()) > 0:
        await asyncio.sleep(delay / 1e9)
    return await gate.review(Question(item.question, item.choices), at)


async def series(gate, items, rate=None, probe=False):
    start_ns = now() + 20_000_000
    jobs = []
    for i, item in enumerate(items):
        offset = (i * 1_000_000_000 // rate) if rate else 0
        if probe and i == 4:
            offset = 2_000_000_000
        jobs.append(due(gate, item, start_ns + offset))
    decisions = await asyncio.gather(*jobs)
    prior = [(d.route, d.suggestion) for d in decisions]
    await gate.drain()
    if prior != [(d.route, d.suggestion) for d in decisions]:
        raise RuntimeError("A late response changed a decision")
    return [d.observation(t.key) for d, t in zip(decisions, items, strict=True)]


async def exercise(model, gate, items, stack):
    blocks, drills = [], {}
    for b, order in enumerate(ORDERS):
        subset = items[b * SIZE : (b + 1) * SIZE]
        for r in order:
            print("Set", b + 1, "rate", r, flush=True)
            rows = await series(gate, subset, r)
            blocks.append({"set": b + 1, "rate": r, "rows": rows})
    print("Delay and process interruption", flush=True)
    model.hold = True
    drills["stall"] = await series(gate, items[:5], probe=True)
    model.hold = False
    # Exactly one active item. Stop only this context's child, after POST #2.
    model.after_send = stack.close
    drills["loss"] = await series(gate, items[:1])
    drills["next"] = await series(gate, items[1:2])
    return blocks, drills


async def collect(args):
    if args.out.exists():
        raise ValueError("Please use a fresh output path")
    runner.verify_files(args.server, args.small, args.large)
    items = lexicon.select_items(json.loads(args.source.read_text(encoding="utf8")))
    with ExitStack() as stack:
        model, first = start(stack, args)
        async with ReviewGate(model) as gate:
            blocks, drills = await exercise(model, gate, items, stack)
    print("New instance", flush=True)
    with ExitStack() as stack:
        fresh, second = start(stack, args)
        async with ReviewGate(fresh) as gate:
            drills["recovery"] = await series(gate, items[:4])
    data = pack([first, second], blocks, drills)
    with args.out.open("x", encoding="utf8", newline="\n") as f:
        f.write(json.dumps(data, separators=(",", ":"), allow_nan=False) + "\n")
    print(json.dumps(data["summary"], indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("server", "large", "small", "source", "out"):
        parser.add_argument("--" + name, type=Path, required=True)
    asyncio.run(collect(parser.parse_args()))
