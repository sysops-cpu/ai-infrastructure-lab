"""Deterministic TeleQnA sampling. Only an aggregate digest leaves the local run."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from pathlib import Path

CATEGORIES = ("Lexicon", "Standards overview", "Standards specifications")
N_BLOCKS = 8
PER_CATEGORY = 32
CALIBRATION = 2
ORDER = ("ABDC", "BCAD", "CDBA", "DACB") * 2
ARMS = {"A": "small-cpu", "B": "small-gpu", "C": "large-cpu", "D": "large-gpu"}
ALPHABET = "ABCDE"
SEED = "telecom-screen-v1"
# Reordering explicitly position-dependent answers can make the key invalid.
REFERENCE = re.compile(
    r"\b(?:above|below|all of|none of|both of|either of|former|latter|"
    r"(?:options?|answers?|both|either|choices?)\s*[\(\[]?[a-e1-5]\b|"
    r"[a-e1-5]\s*(?:and|or|&)\s*[a-e1-5]\b)",
    re.IGNORECASE,
)
# Limit the exercise to ordinary terminology and standards questions.
EXCLUDE = re.compile(
    r"crypt|cipher|attack|malware|exploit|vulnerab|password|intercept|authentication|secret key|jamming|security|spoof|phish|<\|",
    re.IGNORECASE,
)


def fingerprint(b: bytes):
    return hashlib.sha256(b).hexdigest()


@dataclass(frozen=True)
class Item:
    question: str
    choices: tuple[str, ...]
    key: int
    category: int

    def request(self, rotate: bool) -> bytes:
        choices = self.choices[1:] + self.choices[:1] if rotate else self.choices
        labels = ALPHABET[: len(choices)]
        lines = "\n".join(f"{k}. {v}" for k, v in zip(labels, choices, strict=True))
        prompt = (
            "<|im_start|>system\nSelect the best answer to this telecommunications question. "
            "Return only the letter.<|im_end|>\n<|im_start|>user\n"
            f"{self.question}\n{lines}<|im_end|>\n<|im_start|>assistant\n"
        )
        return json.dumps(
            {
                "prompt": prompt,
                "grammar": f"root ::= [{labels}]",
                "n_predict": 1,
                "temperature": 0,
                "seed": 17,
                "cache_prompt": False,
                "n_probs": 12,
            }
        ).encode("ascii")

    def original_index(self, letter: str, rotate: bool) -> int:
        if len(letter) != 1 or letter not in ALPHABET[: len(self.choices)]:
            raise ValueError("Out-of-range option")
        return (ALPHABET.index(letter) + int(rotate)) % len(self.choices)


def parse(row):
    cat = row["category"]
    if cat not in CATEGORIES:
        return None
    question = row["question"].strip()
    choices = tuple(row[k].strip() for k in sorted(row) if k.startswith("option "))
    if len(choices) not in (4, 5) or not question or not all(choices):
        return None
    if len({x.casefold() for x in choices}) != len(choices) or any(
        REFERENCE.search(x) for x in choices
    ):
        return None
    text = "\n".join((question, *choices))
    if EXCLUDE.search(text) or len(text.encode()) > 1250:
        return None
    match = re.fullmatch(r"option ([1-5]): (.+)", row["answer"], flags=re.DOTALL)
    if match is None:
        return None
    key = int(match[1]) - 1
    if key >= len(choices) or match[2].strip() != choices[key]:
        return None
    return Item(question, choices, key, CATEGORIES.index(cat))


def sample(source):
    seen = set()
    buckets = [[] for _ in CATEGORIES]
    for identifier, row in source.items():
        item = parse(row)
        if item is None:
            continue
        identity = " ".join(item.question.casefold().split())
        if identity in seen:
            continue
        seen.add(identity)
        priority = fingerprint((SEED + ":" + identifier).encode())
        buckets[item.category].append((priority, item))
    blocks = [[] for _ in range(N_BLOCKS)]
    for bucket in buckets:
        if len(bucket) < N_BLOCKS * PER_CATEGORY:
            raise ValueError("Too few eligible questions")
        for i, (priority, item) in enumerate(sorted(bucket)[: N_BLOCKS * PER_CATEGORY]):
            blocks[i // PER_CATEGORY].append((priority, item))
    return [[item for _, item in sorted(block)] for block in blocks]


def identity(blocks):
    h = hashlib.sha256()
    for block in blocks:
        for item in block:
            h.update(bytes([item.category, item.key]))
            for rotate in (False, True):
                h.update(item.request(rotate) + b"\n")
    return h.hexdigest()


def load(path: Path):
    return sample(json.loads(path.read_text(encoding="utf8")))


if __name__ == "__main__":
    import sys

    blocks = load(Path(sys.argv[1]))
    print("Items", sum(map(len, blocks)), "workload", identity(blocks))
