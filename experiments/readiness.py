"""Compare startup checks on fresh child processes, or audit an anonymous comparison."""

from __future__ import annotations

import argparse
import asyncio
import json
from contextlib import ExitStack
from pathlib import Path
from statistics import median
from time import perf_counter_ns as now

import arrival_collect as run
import lexicon
import telecom_sample
from arrival_report import LIMIT, natural, require, validate
from review_gate import MODEL, ReviewGate

BASIC = "basic"
EXTENDED = "extended"
ARMS = (BASIC, EXTENDED)
ORDER = [(i + 1, arm) for i in range(8) for arm in (ARMS if i % 2 == 0 else ARMS[::-1])]
BUDGET = 15_000_000


def load(args):
    run.runner.verify_files(args.server, args.small, args.large)
    source = json.loads(args.source.read_text(encoding="utf8"))
    items = lexicon.select_items(source)
    block = telecom_sample.sample(source)[0]
    probes = [q for q in block if q.category == 0][:8]
    if len(probes) != 8 or any(q in items for q in probes):
        raise ValueError("Overlapping probes")
    return probes, items


def success(rows):
    require(len(rows) == 4, "Need four recovery decisions")
    for row in rows:
        validate(row)
    return all(r["route"] in MODEL and r["decision_us"] <= LIMIT for r in rows)


def ready(start):
    require(
        set(start) == {"policy", "boot", "probes", "elapsed_us"},
        "Unexpected launch metadata",
    )
    boot = start["boot"]
    require(
        set(boot) == {"startup_us", "warmup_us", "layers"}
        and boot["layers"] == 29
        and all(natural(x) and x > 0 for x in boot.values()),
        "Launch timing",
    )
    batches = start["probes"]
    elapsed = start["elapsed_us"]
    require(
        natural(elapsed) and elapsed >= boot["startup_us"] + boot["warmup_us"],
        "Impossible elapsed time",
    )
    if start["policy"] == BASIC:
        require(not batches, "Unexpected basic probes")
        return True
    require(
        start["policy"] == EXTENDED and len(batches) == 2,
        "Two additional checks required",
    )
    _, final = (success(rows) for rows in batches)
    minimum = (
        boot["startup_us"]
        + boot["warmup_us"]
        + sum(
            max(max(r["decision_us"], r["worker_us"] or 0) for r in rows)
            for rows in batches
        )
    )
    require(minimum <= elapsed, "Startup omitted a probe")
    return final and elapsed <= BUDGET


async def probe(gate, begin, boot, probes, policy=EXTENDED):
    batches = []
    if policy == EXTENDED:
        batches.append(await run.series(gate, probes[:4]))
        batches.append(await run.series(gate, probes[4:8]))
    return {
        "policy": policy,
        "boot": boot,
        "probes": batches,
        "elapsed_us": (now() - begin) // 1000,
    }


def assess(trial):
    require(
        set(trial) == {"pair", "start", "anchor", "different"}, "Unexpected trial field"
    )
    allow = ready(trial["start"])
    same = success(trial["anchor"])
    varied = success(trial["different"])
    return allow, same and varied


def pack(trials):
    require(len(trials) == len(ORDER), "Incomplete comparison")
    summary = {}
    for t, (i, arm) in zip(trials, ORDER, strict=True):
        require(
            natural(t["pair"]) and (t["pair"], t["start"]["policy"]) == (i, arm),
            "Unexpected order",
        )
    for arm in ARMS:
        sub = [t for t in trials if t["start"]["policy"] == arm]
        outcomes = [assess(t) for t in sub]
        summary[arm] = {
            "starts": len(outcomes),
            "ready": sum(r for r, s in outcomes),
            "safe": sum(s for r, s in outcomes),
            "unsafe_open": sum(r and not s for r, s in outcomes),
            "safe_held": sum(s and not r for r, s in outcomes),
            "median_us": median(t["start"]["elapsed_us"] for t in sub),
        }
    ext = summary[EXTENDED]
    return {
        "workload": lexicon.PIN,
        "calibration": run.runner.DATA_ID,
        "trials": trials,
        "summary": summary,
        "repeat": ext["ready"] >= 7 and ext["unsafe_open"] == 0,
    }


def verify(doc):
    require(doc == pack(doc["trials"]), "Readiness verdict differs")
    return doc["summary"]


def save(path, data):
    with path.open("x", encoding="utf8", newline="\n") as f:
        f.write(json.dumps(data, separators=(",", ":"), allow_nan=False) + "\n")


async def compare(args):
    if args.out.exists():
        raise ValueError("Use a fresh path")
    probes, items = load(args)
    trials = []
    for i, arm in ORDER:
        with ExitStack() as stack:
            begin = now()
            model, boot = run.start(stack, args)
            async with ReviewGate(model) as gate:
                start = await probe(gate, begin, boot, probes, arm)
                anchor = await run.series(gate, items[:4])
                different = await run.series(gate, items[4 * i : 4 * i + 4])
        trial = {"pair": i, "start": start, "anchor": anchor, "different": different}
        allow, safe = assess(trial)
        print(
            i,
            arm,
            round(start["elapsed_us"] / 1e6, 2),
            "ready",
            allow,
            "safe",
            safe,
            flush=True,
        )
        trials.append(trial)
    data = pack(trials)
    save(args.out, data)
    print(data["summary"], "Eligible to repeat:", data["repeat"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ("server", "large", "small", "source", "out", "verify"):
        parser.add_argument("--" + field, type=Path)
    args = parser.parse_args()
    if args.verify:
        print(verify(json.loads(args.verify.read_text(encoding="utf8"))))
    elif all((args.server, args.large, args.small, args.source, args.out)):
        asyncio.run(compare(args))
    else:
        parser.error("Use --verify or all five local paths")
