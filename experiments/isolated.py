"""Try parallel single-report calls after observing drift in mixed batches.

Keep this measurement separate from the serial batch timings. Use end-to-end
elapsed time for a fixed backlog, including thread scheduling and collection.
"""

from __future__ import annotations

import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from random import Random
from statistics import median
from time import perf_counter_ns

from batching import batch_scores, policy
from embed import MODEL, REV, ROOT, Index

ROUNDS = 12
SEED = 130971


def context_probe(index, queries):
    examples = [
        ("Alone", ["T06"], 16),
        ("Alone, padded", ["T06"], 22),
        ("Four copies", ["T06"] * 4, 22),
        ("Mixed batch", ["H12", "T06", "H21", "H31"], 22),
        ("Reversed order", ["H31", "H21", "T06", "H12"], 22),
    ]
    out = []
    for name, ids, width in examples:
        texts = [queries[k] for k in ids]
        if max(len(index.encoder.tokenizer.encode(t).ids) for t in texts) > width:
            raise ValueError("The controlled shape no longer fits.")
        vectors = batch_scores(index, texts, width)
        values = vectors[ids.index("T06")]
        out.append(
            {
                "label": name,
                "ids": ids,
                "width": width,
                "cosines": {
                    doc["id"]: v for doc, v in zip(index.notes, values, strict=True)
                },
            }
        )
    return out


def summarize(rows):
    by_workers = {str(w): [r for r in rows if r["workers"] == w] for w in [1, 2]}
    left, right = by_workers.values()
    if not left or len(left) != len(right):
        raise ValueError("Expected paired blocks.")
    ratios = []
    for a, b in zip(left, right, strict=True):
        if a["epoch"] != b["epoch"] or a["queries"] != b["queries"]:
            raise ValueError("Mismatched traces.")
        ratios.append(a["ns"] / b["ns"])

    def group(items):
        return {
            "median_qps": round(
                median([1e9 * r["queries"] / r["ns"] for r in items]), 2
            ),
            "queries": sum(r["queries"] for r in items),
            "changes": sum(r["changes"] for r in items),
            "max_cosine_delta": max(r["max_cosine_delta"] for r in items),
        }

    return {
        "workers": {key: group(b) for key, b in by_workers.items()},
        "median_paired_speedup": round(median(ratios), 3),
        "min_paired_speedup": round(min(ratios), 3),
        "max_paired_speedup": round(max(ratios), 3),
        "eligible": median(ratios) > 1 and all(row["changes"] == 0 for row in rows),
    }


def compare(index, queries):
    def score(qid):
        return {"id": qid, "values": list(index.score(queries[qid]).values())}

    records = []
    all_scores = []
    order = list(queries) * 4
    with ThreadPoolExecutor(1) as single, ThreadPoolExecutor(2) as pair:
        # Prime both thread pools and the same shared ONNX session.
        for pool in [single, pair]:
            list(pool.map(score, queries))
        for epoch in range(ROUNDS):
            pending = order.copy()
            Random(SEED + epoch).shuffle(pending)
            for workers in [1, 2] if epoch % 2 == 0 else [2, 1]:
                pool = single if workers == 1 else pair
                start = perf_counter_ns()
                outputs = list(pool.map(score, pending))
                elapsed = perf_counter_ns() - start
                records.append(
                    {
                        "epoch": epoch,
                        "workers": workers,
                        "ns": elapsed,
                        "queries": len(outputs),
                    }
                )
                all_scores.extend(outputs)
    verdicts = policy(all_scores)
    if len(verdicts) != len(all_scores):
        raise ValueError("Missing policy outputs.")
    for i, r in enumerate(records):
        block = verdicts[i * len(order) : (i + 1) * len(order)]
        r["changes"] = sum(not x["same"] for x in block)
        r["max_cosine_delta"] = max(x["drift"] for x in block)
    return {
        "model": MODEL,
        "revision": REV,
        "seed": SEED,
        "blocks": ROUNDS,
        "copies": 4,
        "summary": summarize(records),
        "trace": records,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=ROOT / ".cache")
    parser.add_argument("--out", type=Path, help="Optional result folder.")
    args = parser.parse_args()
    idx = Index(args.cache)
    prompts = {
        c["id"]: c["prompt"]
        for name in ["cases", "challenge"]
        for c in json.loads(
            (ROOT / f"docs/benchmarks/{name}.json").read_text(encoding="utf8")
        )
    }
    runs = context_probe(idx, prompts)
    report = compare(idx, prompts)
    print(json.dumps(report["summary"], indent=2))
    if args.out:
        args.out.mkdir(exist_ok=True, parents=True)
        for filename, obj in [("neighbors", runs), ("isolated", report)]:
            (args.out / f"{filename}.json").write_text(
                json.dumps(obj, indent=2) + "\n", encoding="utf8", newline="\n"
            )
