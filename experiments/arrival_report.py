"""Recompute the acceptance decision from anonymous arrival records. No GPU needed."""

from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path

from lexicon import PIN
from review_gate import DEADLINE_NS, FAULTS, MANUAL, MODEL
from telecom_collect import WEIGHTS

RATES = (1, 2, 4, 8)
ORDERS = ((1, 2, 8, 4), (2, 4, 1, 8), (4, 8, 2, 1), (8, 1, 4, 2))
SIZE = 34
LIMIT = 2_000_000
FIELDS = {
    "arrival_us",
    "decision_us",
    "worker_us",
    "worker_result",
    "route",
    "attempts",
    "valid",
    "correct",
}


def require(valid, label):
    if not valid:
        raise ValueError(label)


def natural(x):
    return type(x) is int and x >= 0


def validate(row):
    require(set(row) == FIELDS, "Unexpected arrival fields")
    require(
        all(
            natural(row[k]) for k in ("arrival_us", "decision_us", "attempts", "valid")
        ),
        "Negative counter or time",
    )
    arrival, end, done = (row[k] for k in ("arrival_us", "decision_us", "worker_us"))
    route, outcome = row["route"], row["worker_result"]
    require(arrival <= end and route in MODEL + MANUAL, "Clock or route")
    require(
        type(row["correct"]) is bool if route == "shown" else row["correct"] is None,
        "Only shown suggestions carry labels",
    )
    attempted, valid = row["attempts"], row["valid"]
    if not attempted:
        if done is not None:
            require(natural(done) and done >= arrival and not valid, "Spurious worker")
            require(
                (
                    route == outcome == "deadline"
                    and end >= DEADLINE_NS // 1000 - 20000
                    and done >= DEADLINE_NS // 1000
                )
                or (
                    route == outcome == "suspended"
                    and done <= end < DEADLINE_NS // 1000
                ),
                "Unexpected queued result",
            )
            return
        require(outcome is None and not valid, "Spurious worker")
        require(route in ("overload", "suspended", "deadline"), "Missing model call")
        if route == "deadline":
            require(arrival >= DEADLINE_NS // 1000, "Early refusal")
        return
    require(natural(done) and done >= arrival, "Invalid worker time")
    if outcome in MODEL:
        require(valid == attempted == 2, "Both calls must complete")
    else:
        require(
            outcome in FAULTS
            and 0 <= valid < attempted <= 2
            and attempted == valid + 1,
            "Invalid fault record",
        )
    if route == "deadline":
        # An event loop can wake a little early at its monotonic clock resolution.
        require(end >= DEADLINE_NS // 1000 - 20000, "Unexpectedly early timeout")
    else:
        require(
            route == outcome and done <= end < DEADLINE_NS // 1000,
            "Late or invalid release",
        )


def p95(values):
    return sorted(values)[(95 * len(values) - 1) // 100] if values else None


def summarize(rows):
    for row in rows:
        validate(row)
    all_routes = Counter(row["route"] for row in rows)
    shown = [row for row in rows if row["route"] == "shown"]
    correct = sum(row["correct"] for row in shown)
    latency = p95([row["decision_us"] for row in rows])
    technical = sum(all_routes[k] for k in MANUAL)
    steps = {
        "quality": bool(shown) and correct * 10 >= len(shown) * 9,
        "coverage": len(shown) * 5 >= len(rows) * 2,
        "time": latency is not None and latency <= LIMIT,
        "service": technical == 0,
    }
    return {
        "arrivals": len(rows),
        "attempts": sum(row["attempts"] for row in rows),
        "valid": sum(row["valid"] for row in rows),
        "counts": {k: all_routes[k] for k in MODEL + MANUAL},
        "correct": correct,
        "wrong": len(shown) - correct,
        "infrastructure": technical,
        "p95_us": latency,
        "shown_p95_us": p95([row["decision_us"] for row in shown]),
        "max_schedule_us": max(row["arrival_us"] for row in rows),
        "checks": steps,
        "passed": all(steps.values()),
    }


def check_drills(drills):
    sizes = {"stall": 5, "loss": 1, "next": 1, "recovery": 4}
    require(set(drills) == set(sizes), "Unexpected drills")
    for label, length in sizes.items():
        require(len(drills[label]) == length, "Incomplete drill")
        for row in drills[label]:
            validate(row)
    delayed, extra = drills["stall"][:4], drills["stall"][4]
    lost, following = drills["loss"][0], drills["next"][0]
    return {
        "stall": all(
            r["route"] == "deadline"
            and r["decision_us"] <= LIMIT
            and r["valid"] == 2
            and r["worker_us"] >= 2_200_000
            and r["worker_us"] >= LIMIT + extra["arrival_us"]
            for r in delayed
        )
        and extra["route"] == "overload"
        and extra["decision_us"] <= LIMIT,
        "loss": lost["route"] in FAULTS
        and lost["valid"] == 1
        and lost["decision_us"] <= LIMIT
        and following["route"] == "suspended"
        and following["decision_us"] <= LIMIT,
        "recovery": all(
            r["route"] in MODEL and r["decision_us"] <= LIMIT
            for r in drills["recovery"]
        ),
    }


def pack(starts, blocks, drills):
    require(len(starts) == 2, "Two server starts required")
    for launch in starts:
        require(
            set(launch) == {"layers", "startup_us", "warmup_us"}
            and launch["layers"] == 29
            and all(natural(v) and v > 0 for v in launch.values()),
            "Unexpected startup",
        )
    expected = [(i + 1, r) for i, order in enumerate(ORDERS) for r in order]
    require(len(blocks) == len(expected), "Missing or unexpected blocks")
    for group, (index, rate) in zip(blocks, expected, strict=True):
        require(
            set(group) == {"set", "rate", "rows"}
            and (group["set"], group["rate"]) == (index, rate)
            and natural(group["set"])
            and natural(group["rate"])
            and len(group["rows"]) == SIZE,
            "Unexpected schedule",
        )
    checks = check_drills(drills)
    permitted = all(checks.values())
    highest = None
    rates = {}
    for r in RATES:
        cells = [row for group in blocks if group["rate"] == r for row in group["rows"]]
        summary = summarize(cells)
        permitted = permitted and summary["passed"]
        if permitted:
            highest = r
        rates[str(r)] = {**summary, "eligible": permitted}
    return {
        "workload": PIN,
        "weights": list(WEIGHTS[1:]),
        "starts": starts,
        "blocks": blocks,
        "drills": drills,
        "summary": {"rates": rates, "drills": checks, "highest": highest},
    }


def verify(doc):
    expected = pack(doc["starts"], doc["blocks"], doc["drills"])
    require(doc == expected, "Record and verdict disagree")
    return expected["summary"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    print(
        json.dumps(verify(json.loads(args.report.read_text(encoding="utf8"))), indent=2)
    )
