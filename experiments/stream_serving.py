"""Time a pinned CPU model on localhost. Run with --help for required local files."""

from __future__ import annotations

import argparse
import hashlib
import http.client
import itertools
import json
import os
import secrets
import socket
import subprocess
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path

from stream_report import CONDITIONS, TOKENS, settings, summarize

ROOT = Path(__file__).resolve().parents[1]
SHA = "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db"
HOST = "127.0.0.1"
FLAGS = [
    "--gpu-layers",
    "0",
    "--threads",
    "4",
    "--threads-batch",
    "4",
    "--ctx-size",
    "4096",
    "--no-ui",
    "--no-slots",
    "--no-cache-prompt",
    "--cache-ram",
    "0",
    "--cont-batching",
]


def prompts():
    notes = json.loads((ROOT / "docs/engine/notes.json").read_text(encoding="utf8"))
    return {
        d["id"]: "Write one sentence summarizing this fictional laboratory note. "
        + " ".join([d["title"] + ".", d["scope"], d["check"], d["question"]])
        + "\nSummary:"
        for d in notes
        if d["status"] == "active"
    }


def encode(prompt):
    return json.dumps(
        {
            "prompt": prompt,
            "stream": True,
            "n_predict": TOKENS,
            "temperature": 0,
            "seed": 17,
            "cache_prompt": False,
            "ignore_eos": True,
        }
    ).encode()


def clock():
    return time.perf_counter_ns()


def elapsed(begin, end):
    return round((end - begin) / 1e6, 3)


def parse_events(response, start, now=clock):
    text = hashlib.sha256()
    first = None
    for line in response:
        if not line.startswith(b"data:"):
            continue
        received = now()
        event = json.loads(line[5:])
        if "error" in event:
            raise ValueError("server error")
        content = event.get("content", "")
        if content:
            if first is None:
                first = received
            text.update(content.encode("utf8"))
        if event.get("stop"):
            timing = event["timings"]
            if (
                first is None
                or event["stop_type"] != "limit"
                or timing["predicted_n"] != TOKENS
            ):
                raise ValueError("incomplete token stream")
            return {
                "ok": True,
                "firstMs": elapsed(start, first),
                "endMs": elapsed(start, received),
                "promptTokens": event["tokens_evaluated"],
                "cached": timing["cache_n"],
                "generated": timing["predicted_n"],
                "textDigest": text.hexdigest(),
            }
    raise ValueError("missing end event")


def request(endpoint, body, sync, released):
    port, headers = endpoint
    conn = http.client.HTTPConnection(HOST, port, timeout=20)
    sync.wait(timeout=15)
    start = clock()
    try:
        conn.request("POST", "/completion", body, headers)
        response = conn.getresponse()
        if response.status != 200 or not response.getheader(
            "Content-Type", ""
        ).startswith("text/event-stream"):
            raise ValueError("unexpected response")
        data = parse_events(response, start)
    except (
        OSError,
        http.client.HTTPException,
        ValueError,
        KeyError,
        TypeError,
    ) as problem:
        data = {
            "ok": False,
            "error": type(problem).__name__,
            "endMs": elapsed(start, clock()),
        }
    finally:
        conn.close()
    return {"offsetMs": elapsed(released[0], start), **data}


def group(pool, endpoint, bodies):
    released = []
    barrier = threading.Barrier(len(bodies), action=lambda: released.append(clock()))
    tasks = [pool.submit(request, endpoint, body, barrier, released) for body in bodies]
    return [job.result() for job in tasks]


def ready(port, headers):
    conn = http.client.HTTPConnection(HOST, port, timeout=1)
    try:
        conn.request("GET", "/health", headers=headers)
        return conn.getresponse().status == 200
    except (OSError, http.client.HTTPException):
        return False
    finally:
        conn.close()


@contextmanager
def server(exe, model, slots, batch_threads=4):
    with socket.socket() as probe:
        probe.bind((HOST, 0))
        port = probe.getsockname()[1]
    with tempfile.TemporaryDirectory() as temp:
        key = secrets.token_hex(24)
        keyfile = Path(temp) / "key"
        keyfile.write_text(key + "\n", encoding="ascii")
        headers = {"Authorization": "Bearer " + key, "Content-Type": "application/json"}
        args = [
            str(exe),
            "-m",
            str(model),
            "--host",
            HOST,
            "--port",
            str(port),
            "--api-key-file",
            str(keyfile),
            "--parallel",
            str(slots),
            *FLAGS,
        ]
        args[args.index("--threads-batch") + 1] = str(batch_threads)
        env = {k: v for k, v in os.environ.items() if not k.startswith("LLAMA_")}
        proc = subprocess.Popen(
            args,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            cwd=str(exe.parent),
            env=env,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        try:
            for _ in range(200):
                if proc.poll() is not None:
                    raise RuntimeError("server exited during setup")
                if ready(port, headers):
                    break
                time.sleep(0.1)
            else:
                raise RuntimeError("server did not become ready")
            yield port, headers
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


def measure(exe, model, axis="slots"):
    with model.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != SHA:
            raise ValueError("Expected the pinned Q4_K_M file")
    version = subprocess.run(
        [str(exe), "--version"],
        capture_output=True,
        check=True,
        timeout=10,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if (
        b"13758" not in version.stderr + version.stdout
        and b"df263f8d2" not in version.stderr + version.stdout
    ):
        raise ValueError("Expected llama.cpp b13758")
    bodies = {key: encode(text) for key, text in prompts().items()}
    ids = list(bodies)
    rows = []
    orders = tuple(itertools.permutations(settings(axis)))
    with ThreadPoolExecutor(max_workers=4) as pool:
        for b, order in enumerate(orders):
            sequence = ids[b:] + ids[:b]
            for position, level in enumerate(order):
                slots = level if axis == "slots" else 4
                batch_threads = level if axis == "batchThreads" else 4
                print("Block", b + 1, "of", len(orders), axis, level, flush=True)
                with server(exe, model, slots, batch_threads) as endpoint:
                    warm = group(
                        pool,
                        endpoint,
                        [encode("Short fictional test report. Summary:")] * 4,
                    )
                    if not all(x["ok"] and not x["cached"] for x in warm):
                        raise RuntimeError("warm-up failed")
                    for condition in CONDITIONS if b % 2 == 0 else reversed(CONDITIONS):
                        width = 1 if condition == "solo" else 4
                        for i in range(0, len(ids), width):
                            current = sequence[i : i + width]
                            measured = group(
                                pool, endpoint, [bodies[k] for k in current]
                            )
                            for key, data in zip(current, measured, strict=True):
                                rows.append(
                                    {
                                        "block": b,
                                        "position": position,
                                        "slots": slots,
                                        **(
                                            {"batchThreads": level}
                                            if axis == "batchThreads"
                                            else {}
                                        ),
                                        "condition": condition,
                                        "group": i // width,
                                        "note": key,
                                        **data,
                                    }
                                )
    return {
        "model": "Qwen/Qwen2.5-0.5B-Instruct-GGUF Q4_K_M",
        "sha256": SHA,
        "server": "llama.cpp b13758 CPU",
        "flags": [
            (
                "varies"
                if axis == "batchThreads" and i == FLAGS.index("--threads-batch") + 1
                else value
            )
            for i, value in enumerate(FLAGS)
        ],
        "variable": axis,
        "workload": hashlib.sha256(b"".join(bodies.values())).hexdigest(),
        "summary": summarize(rows, ids, axis),
        "rows": rows,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--server", type=Path, help="Local llama-server executable at build b13758"
    )
    parser.add_argument("--model", type=Path, help="Qwen2.5-0.5B-Instruct Q4_K_M GGUF")
    parser.add_argument("--out", type=Path, default=Path("local-stream.json"))
    parser.add_argument(
        "--verify",
        type=Path,
        help="Recompute a saved summary without running the server",
    )
    parser.add_argument(
        "--variable", choices=["slots", "batchThreads"], default="slots"
    )
    opts = parser.parse_args()
    if opts.verify:
        data = json.loads(opts.verify.read_text(encoding="utf8"))
        variable = data.get("variable", "slots")
        payload = hashlib.sha256(
            b"".join(encode(v) for v in prompts().values())
        ).hexdigest()
        if data["sha256"] != SHA or data["workload"] != payload:
            raise SystemExit("Model or prompts have changed")
        if summarize(data["rows"], list(prompts()), variable) != data["summary"]:
            raise SystemExit("Summary does not match the records")
        print(
            "Recomputed",
            len(data["rows"]),
            "requests. Selected",
            variable,
            data["summary"][
                "selectedSlots" if variable == "slots" else "selectedBatchThreads"
            ],
        )
    else:
        if not opts.model or not opts.server:
            parser.error("Both --model and --server are required")
        if opts.out.exists():
            parser.error("Choose an unused output filename")
        trial = measure(opts.server.resolve(), opts.model.resolve(), opts.variable)
        with opts.out.open("x", encoding="utf8", newline="\n") as f:
            json.dump(trial, f, indent=2, allow_nan=False)
            f.write("\n")
        print("Saved", len(trial["rows"]), "measurements.")
