"""Single-query, warm CPU encoder timings for the 92 synthetic reports."""

import argparse
import json
import platform
from pathlib import Path
from random import Random
from time import perf_counter_ns

import numpy as np
import onnxruntime as ort
from embed import MODEL, REV, ROOT, Index


def measure(cache, repeats):
    inputs = json.loads((ROOT / "docs/engine/scores.json").read_text(encoding="utf8"))[
        "samples"
    ]
    rng = Random(7301)
    index = Index(cache)
    for item in inputs:
        scores = index.score(item["prompt"])
        if any(abs(value - item["cosines"][k]) > 1e-4 for k, value in scores.items()):
            raise ValueError(
                "The local model output drifted. Inspect scores before benchmarking."
            )
    ms = []
    for _ in range(repeats):
        rng.shuffle(inputs)
        for sample in inputs:
            t = perf_counter_ns()
            index.score(sample["prompt"])
            ms.append((perf_counter_ns() - t) / 1e6)
    return {
        "model": MODEL,
        "revision": REV,
        "provider": "CPUExecutionProvider",
        "intra_op_threads": 1,
        "batch": 1,
        "indexed_notes": len(index.notes),
        "system": platform.system(),
        "arch": platform.machine(),
        "python": platform.python_version(),
        "ort": ort.__version__,
        "numpy": np.__version__,
        "warmup": len(inputs),
        "repeats": repeats,
        "samples": len(ms),
        "measures": "tokenization, encoder, normalized pooling, cosine lookup and rounding",
        "excludes": "model loading, corpus indexing, HTTP, decision rules and rendering",
        "median_ms": round(float(np.median(ms)), 3),
        "p95_ms": round(float(np.quantile(ms, 0.95, method="inverted_cdf")), 3),
        "raw_ms": [round(m, 6) for m in ms],
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=ROOT / ".cache")
    parser.add_argument("--repeats", type=int, default=5)
    parser.add_argument("--save", action="store_true")
    args = parser.parse_args()
    if args.repeats < 1:
        parser.error("Provide a positive repeat count.")
    measurement = measure(args.cache, args.repeats)
    if args.save:
        (ROOT / "results/cpu.json").write_text(
            json.dumps(measurement, indent=2) + "\n", encoding="utf8"
        )
    print({k: v for k, v in measurement.items() if k != "raw_ms"})
