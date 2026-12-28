"""Rebuild each interval with SQLite and compare it to the public replay."""

from __future__ import annotations

import argparse
import json
import sqlite3
from fractions import Fraction
from math import comb
from pathlib import Path


def rebuild(data):
    sql = Path(__file__).with_name("fleet_audit.sql").read_text(encoding="utf8")
    db = sqlite3.connect(":memory:")
    try:
        return db.execute(sql, {"trace": data}).fetchall()
    finally:
        db.close()


def calculate(rows):
    # The small binary vector repeats each observed count for its duration.
    # Each byte holds a node count in this trace (the maximum is checked).
    if max(x[2] for x in rows) > 255:
        raise ValueError("Use wider integers for this trace")
    return b"".join(bytes([n]) * (b - a) for a, b, n in rows)


def reserve(values):
    return sorted(values)[len(values) - (len(values) // 1000) - 1]


def audit(source, study):
    reconstructed = calculate(rebuild(source))
    if len(reconstructed) != 3430000:
        raise ValueError("Unexpected trace size")
    sizing = reconstructed[:1960000]
    evaluation = reconstructed[1960000:]
    if study["events"] != len(json.loads(source)) or study["fleet"] != 400:
        raise ValueError("Population mismatch")
    # Sum exact fractions from scratch instead of reusing the sizing implementation.
    p = Fraction(sum(sizing), len(sizing) * 400)
    total = Fraction(0)
    for n in range(401):
        total += comb(400, n) * p**n * (1 - p) ** (400 - n)
        if total >= Fraction(999, 1000):
            break
    proposals = [4, n, reserve(sizing)]
    if study["proposals"] != proposals:
        raise ValueError("Proposals do not reproduce")
    for name, expected in [("sizing", sizing), ("evaluation", evaluation)]:
        w = study["windows"][name]
        if (
            calculate(w["spans"]) != expected
            or w["unavailable"] != sum(expected)
            or w["observed"] != reserve(expected)
        ):
            raise ValueError("Occupancy does not reproduce")
        if w["peak"] != max(expected):
            raise ValueError("Peak differs")
        for r, out in zip(proposals, w["reports"], strict=True):
            binary = expected.translate(bytes(int(x > r) for x in range(256)))
            shortage = expected.translate(bytes(max(0, x - r) for x in range(256)))
            weeks = [sum(binary[i : i + 70000]) for i in range(0, len(binary), 70000)]
            periods = [len(run) for run in binary.split(b"\0") if run]
            expected_report = {
                "breach": sum(weeks),
                "longest": max(periods, default=0),
                "episodes": len(periods),
                "pass": sum(weeks) <= len(binary) // 1000,
                "badWeeks": sum(v > 70 for v in weeks),
                "shortfall": sum(shortage),
                "worstWeek": weeks.index(max(weeks)) + 1,
                "worst": max(weeks),
                "rest": sum(weeks) - max(weeks),
                "restPass": sum(weeks) - max(weeks) <= (len(weeks) - 1) * 70,
            }
            if out != expected_report:
                raise ValueError(f"Exposure mismatch in {name} for {r} spares")
    accepted = [
        400 - r
        for i, r in enumerate(proposals)
        if all(w["reports"][i]["pass"] for w in study["windows"].values())
    ]
    if study["offer"] != max(accepted, default=None):
        raise ValueError("Offer differs")
    return len(reconstructed)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trace", type=Path)
    parser.add_argument("study", type=Path)
    args = parser.parse_args()
    observed = audit(
        args.trace.read_text(encoding="utf8"),
        json.loads(args.study.read_text(encoding="utf8")),
    )
    print(
        "Verified every occupancy tick, all six exposures, reserves and offer.",
        observed,
        "ticks",
    )
