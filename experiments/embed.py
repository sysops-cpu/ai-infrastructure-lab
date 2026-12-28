"""Run a real CPU encoder. Export only cosine scores for the synthetic replays."""

from __future__ import annotations

import argparse
import hashlib
import json
import urllib.request
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parents[1]
MODEL = "sentence-transformers/all-MiniLM-L6-v2"
REV = "1110a243fdf4706b3f48f1d95db1a4f5529b4d41"
GRAPH = "onnx/model_quint8_avx2.onnx"
FILES = {
    "tokenizer.json": "be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037",
    GRAPH: "b941bf19f1f1283680f449fa6a7336bb5600bdcd5f84d10ddc5cd72218a0fd21",
}


def fetch(directory: Path, name: str) -> Path:
    target = directory / Path(name).name
    if target.exists():
        raw = target.read_bytes()
    else:
        url = f"https://huggingface.co/{MODEL}/resolve/{REV}/{name}"
        with urllib.request.urlopen(url, timeout=120) as stream:
            raw = stream.read()
    if hashlib.sha256(raw).hexdigest() != FILES[name]:
        raise ValueError(f"Unexpected {name} at {REV}")
    if not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(raw)
    return target


class Encoder:
    def __init__(self, directory: Path):
        self.tokenizer = Tokenizer.from_file(str(fetch(directory, "tokenizer.json")))
        self.tokenizer.enable_truncation(max_length=256)
        self.tokenizer.no_padding()
        settings = ort.SessionOptions()
        settings.intra_op_num_threads = 1
        self.model = ort.InferenceSession(
            str(fetch(directory, GRAPH)), settings, providers=["CPUExecutionProvider"]
        )

    def encode(self, text: str):
        # Run each example alone. Dynamic quantization must not see neighboring queries.
        fields = self.tokenizer.encode(text)
        features = {
            "input_ids": fields.ids,
            "attention_mask": fields.attention_mask,
            "token_type_ids": fields.type_ids,
        }
        tensors = {
            name: np.asarray([value], dtype=np.int64)
            for name, value in features.items()
        }
        tokens = self.model.run(["last_hidden_state"], tensors)[0][0]
        vector = tokens[np.array(fields.attention_mask, dtype=bool)].mean(axis=0)
        return vector / max(np.linalg.norm(vector), 1e-9)


class Index:
    """Embed a fixed corpus once. Fresh scoring has no access to expected answers."""

    def __init__(self, cache):
        self.encoder = Encoder(cache)
        self.notes = json.loads(
            (ROOT / "docs/engine/notes.json").read_text(encoding="utf8")
        )
        self.bank = np.stack(
            [self.encoder.encode(d["title"] + ". " + d["scope"]) for d in self.notes]
        )

    def score(self, prompt):
        return {
            d["id"]: round(float(score), 6)
            for d, score in zip(
                self.notes, self.bank @ self.encoder.encode(prompt), strict=True
            )
        }


def build(cache, query=None):
    prompts = (
        [query]
        if query
        else [
            c["prompt"]
            for fixture in ("cases", "challenge")
            for c in json.loads(
                (ROOT / f"docs/benchmarks/{fixture}.json").read_text(encoding="utf8")
            )
        ]
    )
    index = Index(cache)
    return {
        "model": MODEL,
        "revision": REV,
        "graph": GRAPH,
        "samples": [{"prompt": q, "cosines": index.score(q)} for q in prompts],
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=ROOT / ".cache")
    parser.add_argument(
        "--query", help="Score one local report. Pipe JSON to retrieval.mjs --stdin."
    )
    parser.add_argument("--out", type=Path, default=ROOT / "docs/engine/scores.json")
    args = parser.parse_args()
    if args.query is not None and not args.query.strip():
        parser.error("Provide a report.")
    data = build(args.cache, args.query)
    if args.query:
        print(json.dumps(data))
    else:
        args.out.write_text(json.dumps(data, indent=2) + "\n", encoding="utf8")
        print(f"Encoded {len(data['samples'])} reports with {data['model']} on CPU.")
