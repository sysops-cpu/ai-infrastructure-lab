"""Measure fixed-batch CPU throughput and audit decision drift on the same 92 reports.

Predefined drop-in criterion: higher paired throughput than singleton inference
and no changes to any action or citation. Evaluation runs outside the timer.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import shutil
import subprocess
import sys
from collections import Counter
from pathlib import Path
from random import Random
from statistics import median
from time import perf_counter_ns

import numpy as np
import onnxruntime as ort
from embed import MODEL, REV, ROOT, Index

SIZES = (1, 4, 8, 16)
SEED = 43791
REPEATS = 12
COPIES = 4


def order_for(epoch, items):
    # Repeat prompts to fill batches exactly. Use identical traffic at each size.
    schedule = items * COPIES
    Random(SEED + epoch).shuffle(schedule)
    return schedule


def batches(order, size):
    if size <= 0 or len(order) % size:
        raise ValueError("Every batch must be full.")
    for start in range(0, len(order), size):
        yield order[start : start + size]


def masked_mean(tokens, mask):
    if tokens.shape[:2] != mask.shape or np.any(mask.sum(axis=1) == 0):
        raise ValueError("Expected one nonempty attention mask per input.")
    pooled = (tokens * mask[:, :, None]).sum(axis=1) / mask.sum(axis=1, keepdims=True)
    return pooled / np.maximum(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-9)


def batch_scores(index, texts, min_width=0):
    # Keep tokenization, padding, inference, normalization, retrieval and
    # rounding inside the timed path for every batch size, including one.
    fields = [index.encoder.tokenizer.encode(text).ids for text in texts]
    n = max(min_width, max(map(len, fields)))
    ids = np.zeros((len(fields), n), dtype=np.int64)
    mask = np.zeros_like(ids)
    for i, row in enumerate(fields):
        ids[i, : len(row)] = row
        mask[i, : len(row)] = 1
    feed = {
        "input_ids": ids,
        "attention_mask": mask,
        "token_type_ids": np.zeros_like(ids),
    }
    tokens = index.encoder.model.run(["last_hidden_state"], feed)[0]
    vectors = masked_mean(tokens, mask.astype(np.float32))
    scores = vectors @ index.bank.T
    return [[round(float(s), 6) for s in row] for row in scores]


def policy(rows):
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Node.js 20+ is needed to evaluate the serving policy.")
    result = subprocess.run(
        [node, str(ROOT / "experiments/audit_batch.mjs")],
        input=json.dumps(rows),
        capture_output=True,
        check=True,
        text=True,
    )
    return json.loads(result.stdout)


def run(cache, epochs):
    index = Index(cache)
    fixtures = [
        c
        for name in ("cases", "challenge")
        for c in json.loads(
            (ROOT / f"docs/benchmarks/{name}.json").read_text(encoding="utf8")
        )
    ]
    qs = {c["id"]: c["prompt"] for c in fixtures}
    ids = list(qs)
    if index.encoder.tokenizer.token_to_id("[PAD]") != 0:
        raise ValueError("Expected PAD ID zero.")
    # One full unmeasured pass per configuration.
    for size in SIZES:
        for batch in batches(order_for(-1, ids), size):
            batch_scores(index, [qs[k] for k in batch])
    rows = []
    score_rows = []
    for epoch in range(epochs):
        trace = order_for(epoch, ids)
        i = epoch % len(SIZES)
        for order, size in enumerate(SIZES[i:] + SIZES[:i]):
            for num, group in enumerate(batches(trace, size)):
                prompts = [qs[k] for k in group]
                start = perf_counter_ns()
                matrix = batch_scores(index, prompts)
                ns = perf_counter_ns() - start
                rows.append(
                    {
                        "epoch": epoch,
                        "order": order,
                        "size": size,
                        "batch": num,
                        "ns": ns,
                        "ids": " ".join(group),
                    }
                )
                score_rows.extend(
                    {"id": k, "values": v} for k, v in zip(group, matrix, strict=True)
                )
        print(f"Completed block {epoch + 1}/{epochs}", file=sys.stderr, flush=True)
    decisions = policy(score_rows)
    if len(decisions) != len(score_rows):
        raise ValueError("Audit cardinality changed.")
    errors = []
    cursor = 0
    for row in rows:
        stop = cursor + row["size"]
        results = decisions[cursor:stop]
        row.update(
            correct=sum(d["correct"] for d in results),
            unwanted=sum(d["unwanted"] for d in results),
            rank_changes=sum(not d["top1"] for d in results),
            changes=sum(not d["same"] for d in results),
            max_cosine_delta=max(d["drift"] for d in results),
        )
        for j, d in enumerate(results):
            if not d["same"]:
                q = score_rows[cursor + j]
                errors.append(
                    {
                        "epoch": row["epoch"],
                        "size": row["size"],
                        "batch": row["batch"],
                        "position": j,
                        "report": q["id"],
                        "before": d["ref"],
                        "after": d["actual"],
                        "cosines": dict(
                            zip(
                                (x["id"] for x in index.notes), q["values"], strict=True
                            )
                        ),
                    }
                )
        cursor = stop
    info = {
        "model": MODEL,
        "revision": REV,
        "provider": "CPUExecutionProvider",
        "threads": 1,
        "python": sys.version.split()[0],
        "numpy": np.__version__,
        "onnxruntime": ort.__version__,
        "seed": SEED,
        "reports": len(qs),
        "copies": COPIES,
        "blocks": epochs,
        "sizes": SIZES,
    }
    return summarize(rows, errors, info), rows, errors


def summarize(rows, errors, info):
    total = info["reports"] * info["copies"]
    results = {}
    for size in info["sizes"]:
        selected = [r for r in rows if r["size"] == size]
        durations = [r["ns"] / 1e6 for r in selected]
        by_block = Counter()
        for r in selected:
            by_block[r["epoch"]] += r["ns"]
        if sum(r["size"] for r in selected) != total * info["blocks"]:
            raise ValueError("Missing batch.")
        speeds = [1e9 * total / by_block[e] for e in range(info["blocks"])]
        if size == 1:
            baseline = speeds
        ratio = [v / base for v, base in zip(speeds, baseline, strict=True)]
        agg = {
            name: sum(r[name] for r in selected)
            for name in ("changes", "rank_changes", "correct", "unwanted")
        }
        examples = Counter(e["report"] for e in errors if e["size"] == size)
        if sum(examples.values()) != agg["changes"]:
            raise ValueError("Changes do not match audit rows.")
        results[str(size)] = {
            **agg,
            "queries": total * info["blocks"],
            "changed_examples": dict(sorted(examples.items())),
            "median_queries_per_second": round(median(speeds), 2),
            "median_paired_speedup": round(median(ratio), 3),
            "min_paired_speedup": round(min(ratio), 3),
            "max_paired_speedup": round(max(ratio), 3),
            "p95_batch_ms": round(
                float(np.quantile(durations, 0.95, method="inverted_cdf")), 3
            ),
            "max_cosine_delta": max(r["max_cosine_delta"] for r in selected),
            "eligible": size > 1 and agg["changes"] == 0 and median(ratio) > 1,
        }
    if results["1"]["changes"] or results["1"]["max_cosine_delta"] > 1e-4:
        raise ValueError("The singleton control no longer matches the public replay.")
    return {"setup": info, "results": results}


def serialize(rows):
    out = io.StringIO()
    write = csv.DictWriter(out, fieldnames=list(rows[0]), lineterminator="\n")
    write.writeheader()
    write.writerows(rows)
    return out.getvalue()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=ROOT / ".cache")
    parser.add_argument(
        "--out", type=Path, help="Optional folder for results and trace files."
    )
    args = parser.parse_args()
    report, trace, changes = run(args.cache, REPEATS)
    print(json.dumps(report, indent=2))
    if args.out:
        args.out.mkdir(parents=True, exist_ok=True)
        for name, source in [("batching", report), ("drift", changes)]:
            (args.out / f"{name}.json").write_text(
                json.dumps(source, indent=2) + "\n", encoding="utf8", newline="\n"
            )
        (args.out / "batches.csv").write_text(
            serialize(trace), encoding="utf8", newline="\n"
        )
