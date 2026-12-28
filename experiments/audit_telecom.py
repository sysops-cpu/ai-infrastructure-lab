"""Independent SQLite check of a saved telecom result."""

import argparse
import json
import sqlite3
from pathlib import Path


def audit(report):
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    try:
        data = [
            dict(x)
            for x in conn.execute(
                Path(__file__)
                .with_name("telecom_audit.sql")
                .read_text(encoding="utf8"),
                {"report": json.dumps(report)},
            )
        ]
    finally:
        conn.close()
    if len(data) != 12:
        raise ValueError("Missing device or policy")
    best = next(([row["arm"], row["policy"]] for row in data if row["passed"]), None)
    if report["summary"]["choice"] != best:
        raise ValueError("Decision differs")
    for row in data:
        profile = report["summary"]["profiles"][row["arm"]]
        if row["cutoff"] != profile["threshold"] or row["n"] != 576:
            raise ValueError("Calibration or sample mismatch")
        expected = profile["metrics"][row["policy"]]
        fields = {k: v for k, v in row.items() if k not in ("arm", "policy", "cutoff")}
        if fields != expected:
            raise ValueError("Incorrect summary")
    return data


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("file", type=Path)
    for row in audit(json.loads(p.parse_args().file.read_text(encoding="utf8"))):
        print(
            row["arm"],
            row["policy"],
            row["shown"],
            row["correct"],
            row["onTime"],
            row["p95"],
            bool(row["passed"]),
        )
