"""Validate a balanced local serving trial and derive the buying decision."""

from __future__ import annotations

import itertools
import math
from collections import defaultdict

SLOTS = (1, 2, 4)
ORDERS = tuple(itertools.permutations(SLOTS))
CONDITIONS = ("solo", "burst")
TOKENS = 32
TARGETS = {"p95FirstMs": 500, "p95EndMs": 3000}


def percentile(values, fraction):
    if not values:
        return None
    if not 0 < fraction <= 1:
        raise ValueError("invalid percentile")
    return sorted(values)[math.ceil(len(values) * fraction) - 1]


def stats(rows):
    groups = defaultdict(list)
    for r in rows:
        groups[r["block"], r["group"]].append(r)
    elapsed = sum(max(x["offsetMs"] + x["endMs"] for x in g) for g in groups.values())
    max_skew = max(
        max(x["offsetMs"] for x in g) - min(x["offsetMs"] for x in g)
        for g in groups.values()
    )
    ok = [r for r in rows if r["ok"]]
    first = [r["firstMs"] for r in ok]
    end = [r["endMs"] for r in ok]
    out = {
        "attempts": len(rows),
        "complete": len(ok),
        "p50FirstMs": percentile(first, 0.5),
        "p95FirstMs": percentile(first, 0.95),
        "p50EndMs": percentile(end, 0.5),
        "p95EndMs": percentile(end, 0.95),
        "maxLaunchSkewMs": round(max_skew, 3),
        "tokensPerActiveSecond": round(1000 * len(ok) * TOKENS / elapsed, 2)
        if elapsed
        else None,
    }
    out["passes"] = (
        bool(ok)
        and len(rows) == len(ok)
        and all(out[key] <= limit for key, limit in TARGETS.items())
    )
    return out


def settings(axis):
    if axis == "slots":
        return SLOTS
    if axis == "batchThreads":
        return (4, 8, 16)
    raise ValueError("Unknown experimental variable")


def validate(rows, note_ids, axis="slots"):
    if len(note_ids) != 12 or len(set(note_ids)) != len(note_ids):
        raise ValueError("12 distinct notes required")
    expected = {
        (b, level, condition, note_ids[(i + b) % 12]): (
            order.index(level),
            i // (4 if condition == "burst" else 1),
        )
        for b, order in enumerate(itertools.permutations(settings(axis)))
        for level in settings(axis)
        for condition in CONDITIONS
        for i in range(12)
    }
    sizes = {}
    for r in rows:
        if axis == "batchThreads" and r["slots"] != 4:
            raise ValueError("The thread sweep holds four slots fixed")
        key = r["block"], r[axis], r["condition"], r["note"]
        if expected.pop(key, None) != (r["position"], r["group"]):
            raise ValueError("duplicate, unexpected or misordered trial")
        for k in ("offsetMs", "endMs"):
            if not math.isfinite(r[k]) or r[k] < 0:
                raise ValueError("invalid clock")
        if not r["ok"]:
            continue
        if not 0 < r["firstMs"] <= r["endMs"] or r["generated"] != TOKENS:
            raise ValueError("incomplete result")
        if not 0 < r["promptTokens"] < 1024 - TOKENS or r["cached"] != 0:
            raise ValueError("context or cache mismatch")
        if sizes.setdefault(r["note"], r["promptTokens"]) != r["promptTokens"]:
            raise ValueError("unequal prompt lengths for identical input")
    if expected:
        raise ValueError("incomplete design")


def summarize(rows, note_ids, axis="slots"):
    validate(rows, note_ids, axis)
    levels = settings(axis)
    metrics = {}
    for level in levels:
        metrics[str(level)] = {}
        for condition in CONDITIONS:
            subset = [
                r for r in rows if r[axis] == level and r["condition"] == condition
            ]
            blocks = [
                stats([r for r in subset if r["block"] == b])
                for b in range(len(ORDERS))
            ]
            metrics[str(level)][condition] = {
                "pooled": stats(subset),
                "passingBlocks": sum(b["passes"] for b in blocks),
                "blocks": blocks,
            }
    passed = [
        level
        for level in levels
        if all(metrics[str(level)][c]["pooled"]["passes"] for c in CONDITIONS)
    ]
    pairs = {
        (r["block"], r["note"]): r["textDigest"]
        for r in rows
        if r["ok"] and r["condition"] == "solo" and r[axis] == levels[0]
    }
    changes = {}
    for level in levels:
        selected = [
            r
            for r in rows
            if r[axis] == level
            and r["condition"] == "burst"
            and r["ok"]
            and (r["block"], r["note"]) in pairs
        ]
        changes[str(level)] = {
            "comparisons": len(selected),
            "different": sum(
                r["textDigest"] != pairs[r["block"], r["note"]] for r in selected
            ),
        }
    return {
        "targets": TARGETS,
        ("selectedSlots" if axis == "slots" else "selectedBatchThreads"): min(passed)
        if passed
        else None,
        (
            "burstTextVsOneSlotSolo" if axis == "slots" else "burstTextVsFourThreadSolo"
        ): changes,
        "metrics": metrics,
    }
