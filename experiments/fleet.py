"""Exact replay of the published InfiniteHBD trace. No node IDs leave this process."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
from collections import Counter, defaultdict
from decimal import Decimal
from itertools import groupby
from pathlib import Path

SHA = "5871b881b341c9526223c025eda3a9bd2f0f875cf8d53441688ccd953e11b80d"
NODES = 400
DAY = 10_000
WEEK = 7 * DAY
START = 4 * DAY
CUT = 200 * DAY
STOP = 347 * DAY
DENOM = 1000
RUNS = ("sizing", "evaluation")


def read_source(path):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != SHA:
        raise ValueError("Trace digest differs from the pinned source")
    return json.loads(data, parse_float=Decimal)


def tick(value):
    number = Decimal(str(value)) * DAY
    if not number.is_finite() or number < 0 or number != int(number):
        raise ValueError("Invalid event time")
    return int(number)


def timeline(events):
    """Return [start, end, number offline] spans inside the event horizon."""
    active = set()
    by_node = Counter()
    last = None
    spans = []
    for t, batch in groupby(events, key=lambda e: tick(e["event_time"])):
        if last is not None:
            if t < last:
                raise ValueError("Unsorted trace")
            if not (0 <= len(by_node) <= NODES):
                raise ValueError("Fleet size exceeded")
            if spans and spans[-1][2] == len(by_node):
                spans[-1][1] = t
            else:
                spans.append([last, t, len(by_node)])
        changes = defaultdict(Counter)
        for e in batch:
            f = e["fault_type"]
            sig = (e["node_id"], f["Level"], f["Class"], f["Desc"])
            if e["event_type"] not in {"fault_start", "fault_end"}:
                raise ValueError("Invalid event")
            changes[sig][e["event_type"]] += 1
        for sig, counts in changes.items():
            n = int(sig in active)
            final = n + counts["fault_start"] - counts["fault_end"]
            if final not in (0, 1) or max(counts.values()) > 1:
                raise ValueError("Unpaired or repeated fault boundary")
            if n == final:
                continue
            if final:
                active.add(sig)
                by_node[sig[0]] += 1
            else:
                active.remove(sig)
                by_node[sig[0]] -= 1
                if not by_node[sig[0]]:
                    del by_node[sig[0]]
        last = t
    if active or not spans:
        raise ValueError("Open faults or no trace intervals")
    return spans


def clip(spans, start, end):
    if not spans or not spans[0][0] <= start < end <= spans[-1][1]:
        raise ValueError("Window extends outside observations")
    result = [
        [max(a, start), min(b, end), n] for a, b, n in spans if b > start and a < end
    ]
    if sum(b - a for a, b, _ in result) != end - start:
        raise ValueError("Incomplete coverage")
    return result


def observed(spans):
    """Exact elapsed-time upper quantile. The breach condition is strictly greater."""
    hist = Counter()
    for a, b, n in spans:
        hist[n] += b - a
    total = sum(hist.values())
    tail = total
    for n in sorted(hist):
        tail -= hist[n]
        if tail * DENOM <= total:
            return n
    raise ValueError("Empty window")


def independent(spans, nodes=NODES):
    """Binomial sizing, using integer powers to avoid rounding near the cutoff."""
    q = sum((b - a) * n for a, b, n in spans)
    p = sum(b - a for a, b, n in spans) * nodes
    if not 0 <= q <= p or not p:
        raise ValueError("Invalid occupancy")
    denom = p**nodes
    mass = 0
    for k in range(nodes + 1):
        mass += math.comb(nodes, k) * q**k * (p - q) ** (nodes - k)
        if (denom - mass) * DENOM <= denom:
            return k
    raise ArithmeticError("Incomplete binomial mass")


def exposure(spans, reserve):
    if not isinstance(reserve, int) or not 0 <= reserve <= NODES:
        raise ValueError("Reserve outside fleet")
    total = breach = lost = longest = streak = episodes = 0
    for a, b, n in spans:
        length = b - a
        total += length
        if n > reserve:
            episodes += int(streak == 0)
            streak += length
            longest = max(longest, streak)
            breach += length
            lost += length * (n - reserve)
        else:
            streak = 0
    if not total:
        raise ValueError("Empty window")
    return {
        "breach": breach,
        "shortfall": lost,
        "longest": longest,
        "episodes": episodes,
        "pass": breach * DENOM <= total,
    }


def weekly(spans, reserve):
    start, end = spans[0][0], spans[-1][1]
    if (end - start) % WEEK:
        raise ValueError("Require whole weeks")
    weeks = [
        exposure(clip(spans, t, t + WEEK), reserve) for t in range(start, end, WEEK)
    ]
    worst = max(range(len(weeks)), key=lambda i: weeks[i]["breach"])
    total = exposure(spans, reserve)
    residual = total["breach"] - weeks[worst]["breach"]
    return {
        **total,
        "badWeeks": sum(not w["pass"] for w in weeks),
        "worstWeek": worst + 1,
        "worst": weeks[worst]["breach"],
        "rest": residual,
        "restPass": residual * DENOM <= end - start - WEEK,
    }


def remove_class(events, excluded):
    """Preserve known observation boundaries when dropping an entire fault class."""
    kept = [x for x in events if x["fault_type"]["Class"] != excluded]
    a, b = tick(events[0]["event_time"]), tick(events[-1]["event_time"])
    if not kept:
        return [[a, b, 0]]
    spans = timeline(kept)
    if spans[0][0] > a:
        spans.insert(0, [a, spans[0][0], 0])
    if spans[-1][1] < b:
        spans.append([spans[-1][1], b, 0])
    return spans


def sensitivity(events, reserve):
    # Exploratory, post-decision bound. Keep every other event fixed.
    counts = Counter(
        x["fault_type"]["Class"] for x in events if x["event_type"] == "fault_start"
    )
    impact = []
    for name, n in sorted(counts.items(), key=lambda item: (-item[1], item[0])):
        spans = remove_class(events, name)
        impact.append(
            {
                "name": name,
                "starts": n,
                "sizing": exposure(clip(spans, START, CUT), reserve)["breach"],
                "evaluation": exposure(clip(spans, CUT, STOP), reserve)["breach"],
            }
        )
    return impact


def build(events):
    all_spans = timeline(events)
    sizes = clip(all_spans, START, CUT)
    locked = [4, independent(sizes), observed(sizes)]
    test = clip(all_spans, CUT, STOP)
    output = {
        "source": SHA,
        "fleet": NODES,
        "ticksPerDay": DAY,
        "events": len(events),
        "affected": len({x["node_id"] for x in events}),
        "proposals": locked,
        "windows": {},
    }
    for key, spans in zip(RUNS, (sizes, test), strict=True):
        output["windows"][key] = {
            "begin": spans[0][0],
            "end": spans[-1][1],
            "spans": spans,
            "unavailable": sum((b - a) * n for a, b, n in spans),
            "peak": max(n for a, b, n in spans),
            "observed": observed(spans),
            "reports": [weekly(spans, r) for r in locked],
        }
    passed = [
        r
        for i, r in enumerate(locked)
        if all(w["reports"][i]["pass"] for w in output["windows"].values())
    ]
    output["offer"] = NODES - min(passed) if passed else None
    output["exploratory"] = sensitivity(events, locked[1])
    return output


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("trace", type=Path)
    p.add_argument("--out", type=Path)
    p.add_argument("--check", type=Path)
    args = p.parse_args()
    result = build(read_source(args.trace))
    if args.check and result != json.loads(args.check.read_text(encoding="utf8")):
        raise ValueError("Saved result differs from replay")
    if args.out:
        args.out.write_text(
            json.dumps(result, separators=(",", ":")) + "\n", encoding="utf8"
        )
    for w in result["windows"].values():
        del w["spans"]
    del result["exploratory"]
    print(json.dumps(result, indent=2))
