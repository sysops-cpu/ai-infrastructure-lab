"""Recompute the pooled latency and throughput table in SQLite, without the benchmark client."""

import argparse
import json
import sqlite3
from contextlib import closing
from pathlib import Path

SQL = Path(__file__).with_name("stream_audit.sql").read_text(encoding="utf8")


def audit(document):
    record = json.loads(document)
    sweep = record.get("variable", "slots") == "batchThreads"
    expected = record["summary"]
    levels = (4, 8, 16) if sweep else (1, 2, 4)
    scores = expected["metrics"]
    with closing(sqlite3.connect(":memory:")) as db:
        db.row_factory = sqlite3.Row
        rows = [dict(row) for row in db.execute(SQL, {"document": document})]
    combinations = {(s, c) for s in levels for c in ("solo", "burst")}
    if {(r["setting"], r["scenario"]) for r in rows} != combinations:
        raise ValueError("Missing or unexpected slot count or condition")
    for row in rows:
        pool = {k: v for k, v in row.items() if k not in ("setting", "scenario")}
        if (
            pool["attempts"] != 72
            or pool != scores[str(row["setting"])][row["scenario"]]["pooled"]
        ):
            raise ValueError("Pooled metrics disagree with SQL")
    choice = next(
        (n for n in levels if all(x["passes"] for x in rows if x["setting"] == n)),
        None,
    )
    if choice != expected["selectedBatchThreads" if sweep else "selectedSlots"]:
        raise ValueError("Incorrect selected configuration")
    return rows


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    data = parser.parse_args().path.read_text(encoding="utf8")
    for row in audit(data):
        print(
            row["setting"],
            row["scenario"],
            row["complete"],
            "complete",
            row["p95FirstMs"],
            "ms first p95",
            row["p95EndMs"],
            "ms end p95",
            row["tokensPerActiveSecond"],
            "tokens/s",
        )
