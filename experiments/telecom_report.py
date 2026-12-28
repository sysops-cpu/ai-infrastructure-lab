"""Audit a telecom screen without exporting questions, model choices or answer keys."""

from __future__ import annotations

import argparse
import json
import math
from collections import Counter
from pathlib import Path

from stream_report import percentile
from telecom_collect import DATA_ID, WEIGHTS, schedule
from telecom_sample import ARMS, CALIBRATION, PER_CATEGORY

GRID = (0, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.925, 0.95, 0.975, 0.99)
OUTER = 96
CUT = OUTER * CALIBRATION
POLICIES = ("once", "checked", "agreement")
LAYER_COUNT = {"A": 0, "B": 25, "C": 0, "D": 29}
ERRORS = {
    "ValueError",
    "TypeError",
    "IndexError",
    "KeyError",
    "OSError",
    "HTTPException",
    "ConnectionAbortedError",
    "ConnectionRefusedError",
    "ConnectionResetError",
    "TimeoutError",
    "RemoteDisconnected",
    "IncompleteRead",
    "BrokenPipeError",
    "JSONDecodeError",
    "BadStatusLine",
}


def require(valid, message):
    if not valid:
        raise ValueError(message)


def number(x):
    return type(x) in {int, float} and math.isfinite(x)


def check_call(call):
    success = {"start", "ms", "tokens", "score", "right"}
    failed = {"start", "ms", "error"}
    require(set(call) in (success, failed), "Unexpected response fields")
    require(
        number(call["start"])
        and number(call["ms"])
        and 0 <= call["start"] <= call["ms"],
        "Invalid clock",
    )
    if "error" in call:
        require(call["error"] in ERRORS, "Unknown error type")
        return
    require(
        type(call["tokens"]) is int and 0 < call["tokens"] <= 2048,
        "Invalid prompt length",
    )
    require(number(call["score"]) and 0 <= call["score"] <= 1, "Invalid score")
    require(type(call["right"]) is bool, "Invalid label comparison")


def compare_choices(x, y):
    return None if x is None or y is None else x == y


def check_agreement(equal, a, b):
    if "error" in a or "error" in b:
        require(equal is None, "Failed comparison marked valid")
    else:
        require(type(equal) is bool, "Missing agreement")
        if equal:
            require(a["right"] == b["right"], "Agreeing answers with different labels")
        elif a["right"] and b["right"]:
            raise ValueError(
                "Different answers to a single-key question both scored correct"
            )


def redact(groups):
    """Map matching choices to one bit. The choice index never leaves the private file."""
    private = {tuple(g["job"]): g for g in groups}
    output = []
    for g in groups:
        require(g["workload"] == DATA_ID, "Workload mismatch")
        block, arm, burst = g["job"]
        cleaned = []
        for i, raw in enumerate(g["rows"]):
            row = {k: raw[k] for k in ("topic", "choices", "first", "second", "agree")}
            code = raw["localChoice"]
            if "error" in row["first"]:
                require(code is None, "Unexpected private choice")
            else:
                require(
                    type(code) is int and 0 <= code < row["choices"], "Invalid option"
                )
            if arm in ("B", "D"):
                cpu = private[(block, "A" if arm == "B" else "C", burst)]["rows"][i]
                row["matchesCpu"] = compare_choices(cpu["localChoice"], code)
            cleaned.append(row)
        output.append({"job": g["job"], "layers": g["layers"], "rows": cleaned})
    return output


def validate(groups, calibration_only=False):
    expected = schedule()
    if calibration_only:
        expected = [job for job in expected if job[0] < CALIBRATION]
    require(len(groups) == len(expected), "Missing or extra groups")
    arms = {key: [] for key in ARMS}
    for packet, job in zip(groups, expected, strict=True):
        require(
            set(packet) == {"job", "layers", "rows"} and tuple(packet["job"]) == job,
            "Unexpected order or fields",
        )
        block, arm, burst = job
        require(
            packet["layers"] == LAYER_COUNT[arm] and len(packet["rows"]) == 4,
            "Placement or width mismatch",
        )
        for i, row in enumerate(packet["rows"]):
            fields = {"topic", "choices", "first", "second", "agree"}
            if arm in ("B", "D"):
                fields.add("matchesCpu")
            require(set(row) == fields, "Unapproved field in anonymous row")
            require(
                type(row["topic"]) is int
                and row["topic"] in range(3)
                and row["choices"] in (4, 5),
                "Unexpected question metadata",
            )
            a, b = row["first"], row["second"]
            check_call(a)
            check_call(b)
            check_agreement(row["agree"], a, b)
            require(len(arms[arm]) == block * OUTER + 4 * burst + i, "Unbalanced arm")
            arms[arm].append(row)
        require(
            max(x["first"]["ms"] for x in packet["rows"])
            <= min(x["second"]["start"] for x in packet["rows"]),
            "Round overlap",
        )
    for key, rows in arms.items():
        for start in range(0, len(rows), OUTER):
            require(
                Counter(r["topic"] for r in rows[start : start + OUTER])
                == {i: PER_CATEGORY for i in range(3)},
                "Stratum mismatch",
            )
        for i, row in enumerate(rows):
            ref = arms["A"][i]
            require(
                (ref["topic"], ref["choices"]) == (row["topic"], row["choices"]),
                "Mismatched items",
            )
            if key in ("B", "D"):
                control = arms["A" if key == "B" else "C"][i]
                check_agreement(row["matchesCpu"], control["first"], row["first"])
                for which in ("first", "second"):
                    pair = (control[which], row[which])
                    if not any("error" in x for x in pair):
                        require(
                            pair[0]["tokens"] == pair[1]["tokens"],
                            "Different token counts by device",
                        )
    return arms


def show(row, threshold):
    return bool(
        threshold is not None
        and row["agree"]
        and min(row["first"]["score"], row["second"]["score"]) >= threshold
    )


def calibrate(rows):
    require(len(rows) == CUT, "Calibration requires exactly two blocks")
    for t in GRID:
        shown = [r for r in rows if show(r, t)]
        if len(shown) >= 32 and 10 * sum(r["first"]["right"] for r in shown) >= 9 * len(
            shown
        ):
            return t
    return None


def measure(rows, policy, threshold=None):
    require(policy in POLICIES and rows, "Invalid policy or split")
    if policy == "agreement":
        threshold = 0
    once = policy == "once"
    failures = sum("error" in r["first"] for r in rows)
    if not once:
        failures += sum("error" in r["second"] for r in rows)
    clocks = [r["first" if once else "second"]["ms"] for r in rows]
    visible = [
        ("error" not in r["first"]) if once else show(r, threshold) for r in rows
    ]
    good = [
        take and row["first"]["right"] for take, row in zip(visible, rows, strict=True)
    ]
    on_time = sum(ok and t <= 2000 for ok, t in zip(good, clocks, strict=True))
    p95 = percentile(clocks, 0.95)
    count, correct = sum(visible), sum(good)
    eligible = once or (policy == "checked" and threshold is not None)
    passed = (
        eligible
        and not failures
        and count * 5 >= 2 * len(rows)
        and correct * 10 >= 9 * count
        and p95 <= 2000
    )
    return {
        "n": len(rows),
        "failedCalls": failures,
        "shown": count,
        "correct": correct,
        "wrong": count - correct,
        "onTime": on_time,
        "p95": p95,
        "eligible": eligible,
        "passed": passed,
    }


def rank(arm, policy, metrics):
    # Lower tuple is preferred. Compare only those satisfying every condition.
    return (
        -metrics["onTime"],
        metrics["wrong"],
        int(policy == "checked"),
        int(arm in ("C", "D")),
        int(arm in ("B", "D")),
    )


def decisions(rows):
    result = {}
    winners = []
    for arm, all_items in rows.items():
        threshold = calibrate(all_items[:CUT])
        items = all_items[CUT:]
        variants = {}
        for policy in POLICIES:
            record = measure(items, policy, threshold)
            if record["passed"]:
                winners.append((rank(arm, policy, record), arm, policy))
            variants[policy] = record
        result[arm] = {"threshold": threshold, "metrics": variants}
    return {"profiles": result, "choice": list(min(winners)[1:]) if winners else None}


def open_private(path, only):
    require(
        path.suffix == ".jsonl"
        and not path.resolve().is_relative_to(Path(__file__).resolve().parents[1]),
        "Keep private input outside repository",
    )
    with path.open(encoding="utf8") as f:
        if only:
            records = [json.loads(next(f)) for _ in range(CALIBRATION * 4 * 24)]
        else:
            records = [json.loads(line) for line in f]
    return redact(records)


def make_public(groups):
    rows = validate(groups)
    return {
        "workload": DATA_ID,
        "weights": list(WEIGHTS),
        "summary": decisions(rows),
        "groups": groups,
    }


def verify(result):
    require(
        result == make_public(result["groups"]),
        "Published summary differs from the records",
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument(
        "--calibrate",
        type=Path,
        help="Read only the first two blocks of a private checkpoint",
    )
    mode.add_argument(
        "--verify",
        type=Path,
        help="Reproduce a published result from the anonymous rows",
    )
    mode.add_argument(
        "--private", type=Path, help="Private checkpoint to redact and audit"
    )
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.calibrate:
        arms = validate(open_private(args.calibrate, True), True)
        for label, rows in arms.items():
            cut = calibrate(rows)
            print(label, cut, measure(rows, "checked", cut))
    else:
        if args.verify:
            record = json.loads(args.verify.read_text(encoding="utf8"))
            verify(record)
        else:
            record = make_public(open_private(args.private, False))
            if args.out:
                args.out.write_text(
                    json.dumps(record, separators=(",", ":"), allow_nan=False) + "\n",
                    encoding="utf8",
                    newline="\n",
                )
        print("Selected", record["summary"]["choice"])
        for arm, profile in record["summary"]["profiles"].items():
            print(arm, profile["threshold"])
            for key, scores in profile["metrics"].items():
                print(key, scores)
