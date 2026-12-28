"""Score two CLINC150 test splits. Keep downloaded text out of the result file."""

from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import urllib.request
from collections import Counter
from pathlib import Path

from embed import ROOT, Index

REVISION = "828f8093932c8fe6ca7936c3d2e52903b1c523de"
URL = f"https://raw.githubusercontent.com/clinc/oos-eval/{REVISION}/data/data_full.json"
SHA = "36923c3705a59e08fe9c3883d8bc2dd966ef93e22cb78ac41171782a698d56e0"
SIZES = {"test": 4500, "oos_test": 1000}


def dataset(cache: Path):
    target = cache / "clinc-full-828f809.json"
    if target.exists():
        data = target.read_bytes()
    else:
        with urllib.request.urlopen(URL, timeout=45) as response:
            data = response.read()
    if hashlib.sha256(data).hexdigest() != SHA:
        raise ValueError("Unexpected CLINC150 file")
    splits = extract(json.loads(data))
    if not target.exists():
        target.parent.mkdir(exist_ok=True, parents=True)
        target.write_bytes(data)
    return splits


def extract(data):
    result = {}
    for key, size in SIZES.items():
        rows = data[key]
        if len(rows) != size:
            raise ValueError("Incomplete split")
        intents = Counter(label for _, label in rows)
        if key == "test" and (len(intents) != 150 or set(intents.values()) != {30}):
            raise ValueError("Unexpected test labels")
        if key == "oos_test" and intents != {"oos": size}:
            raise ValueError("Unexpected OOS labels")
        if any(not isinstance(q, str) or not q.strip() for q, _ in rows):
            raise ValueError("Invalid prompt")
        result[key] = [q for q, _ in rows]
    return result


def measure(cache):
    splits = dataset(cache)
    index = Index(cache)
    # Do not select, drop or deduplicate rows. Repeated utterances count as separate observations.
    inputs = {
        name: [{"prompt": q, "scores": index.score(q)} for q in queries]
        for name, queries in splits.items()
    }
    process = subprocess.run(
        ["node", "experiments/scope.mjs"],
        cwd=ROOT,
        input=json.dumps(inputs, allow_nan=False).encode(),
        capture_output=True,
        check=True,
    )
    return {
        "source": URL,
        "sha256": SHA,
        "duplicatesWithinSplit": {k: len(v) - len(set(v)) for k, v in splits.items()},
        **json.loads(process.stdout),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=ROOT / ".cache")
    parser.add_argument("--save", action="store_true")
    parser.add_argument("--verify", action="store_true")
    options = parser.parse_args()
    record = measure(options.cache)
    report = ROOT / "results/scope.json"
    if options.verify and json.loads(report.read_text(encoding="utf8")) != record:
        raise SystemExit("The recorded results differ. Check the CPU and runtime.")
    if options.save:
        report.write_text(json.dumps(record, indent=2) + "\n", encoding="utf8")
    print(json.dumps(record["totals"], indent=2))
