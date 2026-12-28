"""Recompute the public decisions offline. Python 3.12+ with SQLite, no third-party packages."""

from __future__ import annotations

import argparse
import json
import sqlite3
from contextlib import closing
from pathlib import Path

import arrival_report
import audit_telecom
import fleet
import lexicon
import readiness
import telecom_report
import wave_report

HERE = Path(__file__).resolve().parent
DATA = HERE.parent / "docs" / "benchmarks"


def require(valid, name):
    if not valid:
        raise ValueError(f"Could not reproduce {name}")


def read(name):
    return json.loads((DATA / (name + ".json")).read_text(encoding="utf8"))


def query(study, doc):
    sql = (HERE / (study + "_audit.sql")).read_text(encoding="utf8")
    with closing(sqlite3.connect(":memory:")) as conn:
        conn.row_factory = sqlite3.Row
        return [dict(row) for row in conn.execute(sql, {"input": json.dumps(doc)})]


def fleet_check(doc):
    require(
        doc["source"] == fleet.SHA
        and doc["fleet"] == 400
        and doc["ticksPerDay"] == fleet.DAY,
        "fleet definition",
    )
    start = doc["windows"]["sizing"]["spans"]
    reserves = [4, fleet.independent(start), fleet.observed(start)]
    require(reserves == doc["proposals"], "three reserves")
    successes = []
    for key, begin, end in (
        ("sizing", fleet.START, fleet.CUT),
        ("evaluation", fleet.CUT, fleet.STOP),
    ):
        window = doc["windows"][key]
        require(window["begin"] == begin and window["end"] == end, "period bounds")
        pos = begin
        for a, b, n in window["spans"]:
            require(
                a == pos
                and b > a
                and 0 <= n <= 400
                and all(type(x) is int for x in (a, b, n)),
                "continuous coverage",
            )
            pos = b
        require(pos == end, "full period")
        reports = [fleet.weekly(window["spans"], r) for r in reserves]
        require(reports == window["reports"], "capacity reports")
        successes.append(
            {
                400 - r
                for r, result in zip(reserves, reports, strict=True)
                if result["pass"]
            }
        )
    result = max(set.intersection(*successes), default=None)
    require(result == doc["offer"], "offer")
    return result


def try_offer(doc, offer, weekly):
    results = [
        fleet.weekly(doc["windows"][k]["spans"], 400 - offer) for k in fleet.RUNS
    ]
    missed = sum(s["badWeeks"] for s in results)
    covered = missed == 0 if weekly else all(s["pass"] for s in results)
    return covered, missed


def lexicon_check(doc):
    require(lexicon.pack(doc["groups"]) == doc, "follow-up")
    (row,) = query("lexicon", doc)
    c = doc["summary"]["candidate"]
    require(
        row
        == {
            "questions": c["n"],
            "failures": c["failedCalls"],
            "shown": c["shown"],
            "rights": c["correct"],
            "wrong": c["wrong"],
            "timely": c["onTime"],
            "p95": c["p95"],
            "misses": ",".join(map(str, doc["summary"]["wrongRows"])) or None,
        },
        "SQL follow-up",
    )
    return c


def arrival_check(doc):
    summary = arrival_report.verify(doc)
    rates = summary["rates"]
    sql = query("arrival", doc)
    require([row["rate"] for row in sql] == list(arrival_report.RATES), "rate groups")
    for row in sql:
        name = str(row.pop("rate"))
        values = rates[name]
        actual = {**values, "shown": values["counts"]["shown"]}
        require(all(v == actual[k] for k, v in row.items()), "SQL arrivals at " + name)
    require(
        max((int(k) for k, v in rates.items() if v["eligible"]), default=None)
        == summary["highest"],
        "ordered release rule",
    )
    return summary


def wave_check(doc):
    result = wave_report.assess(doc)
    rows = query("waves", doc)
    require([v["arm"] for v in rows] == ["immediate", "serial"], "scheduled designs")
    for row in rows:
        r = result[row.pop("arm")]
        match = {
            **r,
            "shown": r["counts"]["shown"],
            "missed_waves": len(r["blocked_waves"]),
            "missed_starts": r["first_waves"].count(False),
        }
        require(all(v == match[k] for k, v in row.items()), "SQL wave summary")
    return result


def run(offer, weekly):
    capacity = read("fleet")
    original = fleet_check(capacity)
    general = read("telecom")
    telecom_report.verify(general)
    audit_telecom.audit(general)
    cpu, gpu = (general["summary"]["profiles"][k]["metrics"]["once"] for k in "CD")
    narrow = lexicon_check(read("lexicon"))
    traffic = arrival_check(read("arrivals"))
    print(
        f"Capacity | Highest passing original offer across both pooled periods: {original}/400."
    )
    passed, misses = try_offer(capacity, offer, weekly)
    term = "weekly" if weekly else "pooled"
    print(
        f"Scenario | {offer}/400 at 99.9% {term}: {'PASS' if passed else 'FAIL'}. "
        f"Weeks below target: {misses}/49."
    )
    print(
        f"Telecom  | On time and correct per {gpu['n']}: {gpu['onTime']} GPU, "
        f"{cpu['onTime']} CPU. Qualified broad policy: {general['summary']['choice']}."
    )
    print(
        f"Terms    | {narrow['correct']}/{narrow['shown']} correct when shown. "
        f"{narrow['n'] - narrow['shown']} referred. Screen passed: {narrow['passed']}."
    )
    for r, values in traffic["rates"].items():
        print(
            f"Load     | {r}/s: {values['correct']}/{values['counts']['shown']} correct, "
            f"{values['infrastructure']} service referrals, p95 {values['p95_us'] / 1000:.1f} ms. "
            f"Eligible: {values['eligible']}."
        )
    print(
        "Drills   | "
        + ", ".join(
            f"{label}={'pass' if ok else 'fail'}"
            for label, ok in traffic["drills"].items()
        )
    )
    trials = read("readiness")
    for policy, trial in readiness.verify(trials).items():
        print(
            f"Startup  | {policy}: {trial['unsafe_open']} of {trial['starts']} opened and missed, "
            f"median readiness {trial['median_us'] / 1e6:.2f} s."
        )
    print("Original full retest authorized:", trials["repeat"])
    waves = wave_check(read("waves"))
    for arm in ("immediate", "serial"):
        r = waves[arm]
        print(
            f"Waves    | {arm}: {r['correct']}/{r['counts']['shown']} correct, "
            f"{len(r['blocked_waves'])}/34 waves with service referrals, p95 {r['p95_us'] / 1000:.1f} ms."
        )
    print("Serial expiry, loss and restart:", waves["drills"])
    print(
        "Scheduled session eligible for another supervised test:", waves["next_trial"]
    )
    print(
        "Verified saved records. No model inference, raw label audit or production traffic."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offer", type=int, default=367, help="360 to 400 servers")
    parser.add_argument(
        "--weekly", action="store_true", help="Test each week independently"
    )
    args = parser.parse_args()
    if not 360 <= args.offer <= 400:
        parser.error("Use 360 through 400")
    run(args.offer, args.weekly)
