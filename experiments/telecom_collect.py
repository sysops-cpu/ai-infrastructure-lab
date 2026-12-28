"""Compare two local models on CPU and Vulkan. See TELECOM-PROTOCOL.md."""

from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import math
import os
import re
import secrets
import socket
import subprocess
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path

from stream_serving import HOST, clock, elapsed, ready
from telecom_sample import ARMS, ORDER, Item, identity, load

DATA_ID = "374ee92c4fbc6e68b4b8e5392cc66afc98f2dc3ffb40a5f55fc2def01a148cf6"
WEIGHTS = (
    "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db",
    "dfce12e3862a5283ccfb88221b48480e58745165de856439950d0f22590580db",
    "539cf93f78e887edea1c04e2d7d8cdaca9d01dae9c9025bcb8accbe29df3d72a",
)
BUILD = "df263f8d2"
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
FIXED = [
    "--parallel",
    "4",
    "--threads",
    "4",
    "--threads-batch",
    "16",
    "--ctx-size",
    "8192",
    "--fit",
    "off",
    "--no-ui",
    "--no-slots",
    "--no-cache-prompt",
    "--cache-ram",
    "0",
    "--cont-batching",
    "--flash-attn",
    "off",
    "--log-verbosity",
    "4",
]
CPU = ["--device", "none", "--gpu-layers", "0", "--no-op-offload", "--no-kv-offload"]
GPU = ["--device", "Vulkan0", "--gpu-layers", "all"]
WARM = Item("Which number is odd?", ("4", "6", "8", "5"), 3, 0)


def verify_files(exe, small, large):
    version = subprocess.run(
        [str(exe), "--version"],
        timeout=30,
        capture_output=True,
        check=True,
        creationflags=HIDDEN,
    )
    if BUILD.encode() not in version.stdout + version.stderr:
        raise ValueError("Use the pinned llama.cpp b13758 build")
    if not large.name.endswith("-00001-of-00002.gguf"):
        raise ValueError("Specify shard one of the official two-shard release")
    shard = large.with_name(large.name.replace("-00001-of-", "-00002-of-"))
    for path, expected in zip((small, large, shard), WEIGHTS, strict=True):
        with path.open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != expected:
                raise ValueError("Unexpected GGUF digest")


def placement(log, arm):
    target = 25 if arm in "AB" else 29
    offload = target if arm in "BD" else 0
    found = re.findall(r"\boffloaded (\d+)/(\d+) layers to GPU\b", log)
    if found != [(str(offload), str(target))]:
        raise RuntimeError("Unexpected layer placement")
    if bool(re.search(r"Vulkan0\s+model buffer size", log)) != bool(offload):
        raise RuntimeError("Vulkan buffer does not match requested device")
    if not re.search(r"flash_attn\s+= disabled", log):
        raise RuntimeError("Unexpected attention mode")
    return offload


@contextmanager
def engine(exe, model, arm):
    with socket.socket() as probe:
        probe.bind((HOST, 0))
        port = probe.getsockname()[1]
    with tempfile.TemporaryDirectory() as folder:
        secret = secrets.token_hex(24)
        key = Path(folder) / "key"
        key.write_text(secret + "\n", encoding="ascii")
        headers = {
            "Authorization": "Bearer " + secret,
            "Content-Type": "application/json",
        }
        args = [
            str(exe),
            "-m",
            str(model),
            "--host",
            HOST,
            "--port",
            str(port),
            "--api-key-file",
            str(key),
            *FIXED,
            *(GPU if arm in "BD" else CPU),
        ]
        env = {
            k: v for k, v in os.environ.items() if not k.startswith(("LLAMA_", "GGML_"))
        }
        log = Path(folder) / "startup"
        with log.open("wb") as stream:
            proc = subprocess.Popen(
                args,
                cwd=exe.parent,
                stdout=stream,
                stderr=stream,
                env=env,
                creationflags=HIDDEN,
            )
            try:
                for _ in range(600):
                    if proc.poll() is not None:
                        raise RuntimeError("Local model server stopped during setup")
                    if ready(port, headers):
                        break
                    time.sleep(0.2)
                else:
                    raise TimeoutError("Server did not become ready")
                loaded = placement(log.read_text(encoding="utf8", errors="ignore"), arm)
                yield (port, headers), loaded
            finally:
                if proc.poll() is None:
                    proc.terminate()
                    try:
                        proc.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait()


def parse_result(x, item, rotate):
    t = x["timings"]
    if (
        x["truncated"]
        or x["stop_type"] != "limit"
        or t["cache_n"] != 0
        or t["predicted_n"] != 1
    ):
        raise ValueError("Incomplete or reused prompt")
    if not 1 <= x["tokens_evaluated"] == t["prompt_n"] <= 2048:
        raise ValueError("Unexpected prompt accounting")
    (probability,) = x["completion_probabilities"]
    if probability["token"] != x["content"]:
        raise ValueError("Score mismatch")
    idx = item.original_index(x["content"], rotate)
    logp = probability["logprob"]
    if not math.isfinite(logp) or logp > 0:
        raise ValueError("Invalid score")
    return {
        "choice": idx,
        "right": idx == item.key,
        "tokens": t["prompt_n"],
        "score": round(math.exp(logp), 6),
    }


def submit(endpoint, sync, starts, item, rotate, body):
    port, headers = endpoint
    client = http.client.HTTPConnection(HOST, port, timeout=90)
    sync.wait(timeout=20)
    begin = clock()
    try:
        client.request("POST", "/completion", body, headers)
        response = client.getresponse()
        if response.status != 200:
            raise ValueError("Failed HTTP request")
        payload = json.load(response)
        received = clock()
        result = parse_result(payload, item, rotate)
    except (
        OSError,
        http.client.HTTPException,
        ValueError,
        KeyError,
        TypeError,
        IndexError,
    ) as exc:
        received = clock()
        result = {"error": type(exc).__name__}
    finally:
        client.close()
    return {
        "start": elapsed(starts[0], begin),
        "ms": elapsed(starts[0], received),
        **result,
    }


def pair(pool, endpoint, items):
    bodies = [[item.request(r) for item in items] for r in (False, True)]
    starts = []
    rounds = []
    for r, batch in enumerate(bodies):
        barrier = threading.Barrier(4, action=lambda: starts.append(clock()))
        futures = [
            pool.submit(submit, endpoint, barrier, starts, item, bool(r), body)
            for item, body in zip(items, batch, strict=True)
        ]
        rounds.append([f.result() for f in futures])
    rows = []
    for item, first, second in zip(items, *rounds, strict=True):
        a = first.pop("choice", None)
        b = second.pop("choice", None)
        rows.append(
            {
                "localChoice": a,
                "topic": item.category,
                "choices": len(item.choices),
                "first": first,
                "second": second,
                "agree": a == b if a is not None and b is not None else None,
            }
        )
    return rows


def schedule():
    return [
        (block, arm, burst)
        for block, order in enumerate(ORDER)
        for arm in order
        for burst in range(24)
    ]


def checkpoint(path):
    jobs = schedule()
    existing = []
    if path.exists():
        existing = [
            json.loads(line) for line in path.read_text(encoding="utf8").splitlines()
        ]
        if len(existing) > len(jobs):
            raise ValueError("Unexpected extra data")
        for job, x in zip(jobs[: len(existing)], existing, strict=True):
            if (
                x["workload"] != DATA_ID
                or tuple(x["job"]) != job
                or len(x["rows"]) != 4
            ):
                raise ValueError("Mismatched checkpoint")
    return jobs[len(existing) :]


def collect(args):
    verify_files(args.server, args.small, args.large)
    blocks = load(args.source)
    if identity(blocks) != DATA_ID:
        raise ValueError("Use the pinned dataset and selector")
    pending = checkpoint(args.out)
    if not pending:
        print("Complete. No requests sent.")
        return
    with (
        ThreadPoolExecutor(max_workers=4) as pool,
        args.out.open("a", encoding="utf8") as f,
    ):
        for block, order in enumerate(ORDER):
            for arm in order:
                tasks = [job for job in pending if job[:2] == (block, arm)]
                if not tasks:
                    continue
                print(
                    "Block",
                    block + 1,
                    ARMS[arm],
                    "first burst",
                    tasks[0][2] + 1,
                    flush=True,
                )
                model = args.small if arm in "AB" else args.large
                with engine(args.server, model, arm) as (endpoint, layers):
                    warm = pair(pool, endpoint, [WARM] * 4)
                    if any(r["agree"] is None for r in warm):
                        raise RuntimeError("Invalid warm-up")
                    for job in tasks:
                        start = job[2] * 4
                        rows = pair(pool, endpoint, blocks[block][start : start + 4])
                        record = {
                            "workload": DATA_ID,
                            "job": job,
                            "layers": layers,
                            "rows": rows,
                        }
                        f.write(
                            json.dumps(record, separators=(",", ":"), allow_nan=False)
                            + "\n"
                        )
                        f.flush()
                print("Saved", len(tasks), "bursts", flush=True)
                if args.one_arm:
                    return


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for flag in ("server", "small", "large", "source", "out"):
        p.add_argument("--" + flag, required=True, type=Path)
    p.add_argument(
        "--one-arm", action="store_true", help="Pause after one configuration"
    )
    args = p.parse_args()
    if not args.out.name.endswith(".jsonl"):
        p.error("--out must be a private .jsonl path outside the repository")
    if args.out.resolve().is_relative_to(Path(__file__).resolve().parents[1]):
        p.error("Keep the private checkpoint outside the repository")
    collect(args)
