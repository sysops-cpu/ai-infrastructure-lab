"""Separate follow-up on the remaining eligible terminology questions."""

from __future__ import annotations

import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from math import sqrt
from pathlib import Path

import telecom_collect as runner
import telecom_report as report
import telecom_sample as selector

PIN = "057b2915a18d543ce1264d9de1cec4be9c5021777e538b851da5f9be6b148fc4"
FLOOR = 0.99


def select_items(source):
    original = selector.sample(source)
    if selector.identity(original) != runner.DATA_ID:
        raise ValueError("Use the original workload")
    seen = set()
    eligible = []
    for key, row in source.items():
        item = selector.parse(row)
        if item is None:
            continue
        normalized = " ".join(item.question.casefold().split())
        if normalized in seen:
            continue
        seen.add(normalized)
        if item.category == 0:
            code = selector.fingerprint((selector.SEED + ":" + key).encode())
            eligible.append((code, item))
    items = [item for _, item in sorted(eligible)[256:]]
    prior = {
        " ".join(t.question.casefold().split()) for block in original for t in block
    }
    if any(" ".join(t.question.casefold().split()) in prior for t in items):
        raise ValueError("Overlap with the first study")
    if len(items) != 136 or selector.identity([items]) != PIN:
        raise ValueError("Unexpected follow-up questions")
    return items


def interval(k, n):
    if n == 0:
        return None
    z = 1.959963984540054
    mid = (k + z * z / 2) / (n + z * z)
    half = z * sqrt(k * (1 - k / n) + z * z / 4) / (n + z * z)
    return [round(max(0, mid - half), 6), round(min(1, mid + half), 6)]


def summarize(groups):
    report.require(len(groups) == 34, "Require 34 complete bursts")
    rows = []
    for i, burst in enumerate(groups):
        report.require(
            set(burst) == {"group", "rows", "layers"}
            and burst["group"] == i
            and burst["layers"] == 29
            and len(burst["rows"]) == 4,
            "Invalid group",
        )
        for row in burst["rows"]:
            report.require(
                set(row) == {"topic", "choices", "first", "second", "agree"}
                and row["topic"] == 0
                and row["choices"] in (4, 5),
                "Unexpected row",
            )
            a, b = row["first"], row["second"]
            report.check_call(a)
            report.check_call(b)
            report.check_agreement(row["agree"], a, b)
            rows.append(row)
        report.require(
            max(r["first"]["ms"] for r in burst["rows"])
            <= min(r["second"]["start"] for r in burst["rows"]),
            "Bad clock",
        )
    signed = report.measure(rows, "checked", FLOOR)
    diagnostics = {}
    for key in ("once", "agreement"):
        values = report.measure(rows, key)
        diagnostics[key] = {
            k: v for k, v in values.items() if k not in ("passed", "eligible")
        }
    return {
        "candidate": signed,
        "wilson95": interval(signed["correct"], signed["shown"]),
        "wrongRows": [
            i + 1
            for i, r in enumerate(rows)
            if report.show(r, FLOOR) and not r["first"]["right"]
        ],
        "diagnostics": diagnostics,
    }


def pack(groups):
    return {
        "workload": PIN,
        "floor": FLOOR,
        "weights": list(runner.WEIGHTS[1:]),
        "groups": groups,
        "summary": summarize(groups),
    }


def collect(args):
    runner.verify_files(args.server, args.small, args.large)
    items = select_items(json.loads(args.source.read_text(encoding="utf8")))
    groups = []
    if args.out.exists():
        raise ValueError("Use a new output path")
    with (
        ThreadPoolExecutor(max_workers=4) as pool,
        runner.engine(args.server, args.large, "D") as (endpoint, loaded),
    ):
        warm = runner.pair(pool, endpoint, [runner.WARM] * 4)
        if any(r["agree"] is None for r in warm):
            raise RuntimeError("Warm-up failed")
        for start in range(0, len(items), 4):
            results = runner.pair(pool, endpoint, items[start : start + 4])
            for row in results:
                row.pop("localChoice")
            groups.append({"group": start // 4, "layers": loaded, "rows": results})
    result = pack(groups)
    with args.out.open("x", encoding="utf8", newline="\n") as f:
        f.write(json.dumps(result, separators=(",", ":"), allow_nan=False) + "\n")
    return result


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--verify", type=Path)
    for flag in ("server", "small", "large", "source", "out"):
        p.add_argument("--" + flag, type=Path)
    args = p.parse_args()
    if args.verify:
        d = json.loads(args.verify.read_text(encoding="utf8"))
        if pack(d["groups"]) != d:
            raise ValueError("Invalid result")
    else:
        if not all([args.server, args.large, args.small, args.source, args.out]):
            p.error("Provide --verify or all paths for a new study")
        d = collect(args)
    print(d["summary"])
