"""Scheduled four-reviewer experiment. Keep all wave arrivals, even refusals."""

from __future__ import annotations

import argparse
import asyncio
from contextlib import ExitStack
from pathlib import Path
from time import perf_counter_ns as now

import arrival_collect as run
import readiness
from review_gate import ReviewGate

SIZES = (9, 8, 9, 8)
ARMS = ("immediate", "serial")
ORDER = [(i, arm) for i in range(4) for arm in (ARMS if i % 2 == 0 else ARMS[::-1])]


async def schedule(gate, items):
    if len(items) % 4:
        raise ValueError("Use full groups of four")
    base = now() + 20_000_000
    jobs = [
        run.due(gate, item, base + (i // 4) * 2_000_000_000)
        for i, item in enumerate(items)
    ]
    results = await asyncio.gather(*jobs)
    await gate.drain()
    waves = []
    for i in range(0, len(items), 4):
        group = results[i : i + 4]
        indices = sorted(range(4), key=lambda j: group[j].received)
        waves.append(
            [
                {
                    "position": indices.index(j) + 1,
                    "begin_us": r.begin_us(),
                    "result": r.observation(items[i + j].key),
                }
                for j, r in enumerate(group)
            ]
        )
    return waves


async def collect(args):
    if args.out.exists():
        raise ValueError("Use an unused output path")
    _, items = readiness.load(args)
    groups, drills = [], {}
    for i, arm in ORDER:
        first = sum(SIZES[:i]) * 4
        n = SIZES[i] * 4
        print("Group", i + 1, arm, n, "questions", flush=True)
        with ExitStack() as stack:
            model, launch = run.start(stack, args)
            async with ReviewGate(model, serial=(arm == "serial")) as gate:
                waves = await schedule(gate, items[first : first + n])
                groups.append(
                    {"block": i + 1, "arm": arm, "launch": launch, "waves": waves}
                )
                if arm == "serial" and i == 3:
                    print("Testing expiry and process loss", flush=True)
                    model.hold = True
                    drills["stall"] = await run.series(gate, items[:5], probe=True)
                    model.hold = False
                    model.after_send = stack.close
                    drills["loss"] = await run.series(gate, items[:1])
                    drills["next"] = await run.series(gate, items[1:2])
        if arm == "serial" and i == 3:
            with ExitStack() as stack:
                fresh, launch = run.start(stack, args)
                drills["restart"] = launch
                async with ReviewGate(fresh, serial=True) as gate:
                    drills["recovery"] = await run.series(gate, items[:4])
    data = {"workload": readiness.lexicon.PIN, "blocks": groups, "drills": drills}
    readiness.save(args.out, data)
    print("Stored all waves and drills", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("source", "large", "small", "server", "out"):
        parser.add_argument("--" + name, type=Path, required=True)
    asyncio.run(collect(parser.parse_args()))
