"""Check the scheduled workload and recompute every pass condition offline."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from statistics import median

from arrival_report import LIMIT, natural, require, summarize, validate
from lexicon import PIN
from review_gate import DEADLINE_NS, FAULTS, MANUAL, MODEL
from waves import ARMS, ORDER, SIZES


def launch(boot):
    require(
        set(boot) == {"layers", "startup_us", "warmup_us"}
        and boot["layers"] == 29
        and all(natural(x) and x > 0 for x in boot.values()),
        "Incomplete startup",
    )


def check_wave(wave, serial):
    require(len(wave) == 4, "Partial wave")
    queue = sorted(wave, key=lambda d: d["position"])
    last = 0
    prev = 0
    for i, ticket in enumerate(queue, 1):
        require(
            set(ticket) == {"position", "begin_us", "result"}
            and natural(ticket["position"])
            and ticket["position"] == i,
            "Invalid position",
        )
        row = ticket["result"]
        validate(row)
        require(row["arrival_us"] >= prev, "Arrival order differs")
        prev = row["arrival_us"]
        time = ticket["begin_us"]
        if row["attempts"]:
            require(
                natural(time) and prev <= time <= row["worker_us"], "Bad dispatch time"
            )
            if serial:
                require(
                    time >= last and time < DEADLINE_NS // 1000,
                    "Late or concurrent dispatch",
                )
            last = row["worker_us"]
        else:
            require(time is None, "Not dispatched")
    return all(t["result"]["route"] in MODEL for t in wave)


def summary(groups, arm):
    all_waves = []
    first = []
    for g in groups:
        if g["arm"] != arm:
            continue
        flags = [check_wave(w, arm == "serial") for w in g["waves"]]
        first.append(flags[0])
        all_waves.extend(g["waves"])
    rows = [t["result"] for wave in all_waves for t in wave]

    def begin(index):
        times = [
            t["begin_us"]
            for wave in all_waves
            for t in wave
            if t["position"] == index and t["begin_us"] is not None
        ]
        return median(times) if times else None

    return {
        **summarize(rows),
        "max_us": max(r["decision_us"] for r in rows),
        "blocked_waves": [
            i + 1
            for i, w in enumerate(all_waves)
            if any(t["result"]["route"] in MANUAL for t in w)
        ],
        "first_waves": first,
        "median_dispatch_us": [begin(i) for i in range(1, 5)],
    }


def inspect_drills(drills):
    launch(drills["restart"])
    counts = {"stall": 5, "loss": 1, "next": 1, "recovery": 4}
    require(set(drills) == set(counts) | {"restart"}, "Unexpected drill keys")
    for key, count in counts.items():
        require(len(drills[key]) == count, "Drill incomplete")
        for r in drills[key]:
            validate(r)
    stalled = drills["stall"][:4]
    extra = drills["stall"][-1]
    lost, after = drills["loss"][0], drills["next"][0]
    return {
        "expiry": all(
            r["route"] == "deadline"
            and r["decision_us"] <= LIMIT
            and r["worker_us"] is not None
            and r["worker_us"] >= LIMIT + extra["arrival_us"]
            for r in stalled
        )
        and sorted(r["attempts"] for r in stalled) == [0, 0, 0, 2]
        and sum(r["valid"] for r in stalled) == 2
        and extra["route"] == "overload"
        and extra["decision_us"] <= LIMIT,
        "loss": lost["route"] in FAULTS
        and lost["valid"] == 1
        and lost["decision_us"] <= LIMIT
        and after["route"] == "suspended"
        and after["decision_us"] <= LIMIT,
        "recovery": all(
            r["route"] in MODEL and r["decision_us"] <= LIMIT
            for r in drills["recovery"]
        ),
    }


def assess(record):
    require(
        set(record) == {"blocks", "drills", "workload"} and record["workload"] == PIN,
        "Unknown workload",
    )
    groups = record["blocks"]
    require(len(groups) == len(ORDER), "Missing block")
    for b, (i, arm) in zip(groups, ORDER, strict=True):
        require(
            set(b) == {"arm", "block", "launch", "waves"}
            and b["arm"] == arm
            and natural(b["block"])
            and b["block"] == i + 1
            and len(b["waves"]) == SIZES[i],
            "Block mismatch",
        )
        launch(b["launch"])
    arms = {k: summary(groups, k) for k in ARMS}
    drills = inspect_drills(record["drills"])
    return {
        **arms,
        "drills": drills,
        "next_trial": arms["serial"]["passed"] and all(drills.values()),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    print(
        json.dumps(
            assess(json.loads(parser.parse_args().file.read_text(encoding="utf8"))),
            indent=2,
        )
    )
