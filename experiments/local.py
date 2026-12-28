"""Local-only LinkOps demo. Use the CLI for non-interactive queries."""

from __future__ import annotations

import argparse
import json
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock

from embed import MODEL, ROOT, Index


class LabHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT / "docs"), **kwargs)

    def log_message(self, *args):
        # The local demo intentionally keeps no HTTP or query log.
        return

    def guess_type(self, path):
        if path.endswith(".mjs"):
            return "text/javascript"
        return super().guess_type(path)

    def send_json(self, obj, status=200):
        body = json.dumps(obj, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/encoder":
            return self.send_json({"model": MODEL})
        return super().do_GET()

    def do_POST(self):
        if self.path != "/api/score":
            return self.send_error(HTTPStatus.NOT_FOUND)
        if (
            self.headers.get("Host") != self.server.host
            or self.headers.get("Origin") != self.server.origin
        ):
            return self.send_error(HTTPStatus.FORBIDDEN)
        if self.headers.get_content_type() != "application/json":
            return self.send_error(HTTPStatus.UNSUPPORTED_MEDIA_TYPE)
        try:
            size = int(self.headers["Content-Length"] or 0)
            if not 0 < size <= 4096:
                raise ValueError
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict) or not isinstance(data.get("prompt"), str):
                raise TypeError
            prompt = data["prompt"].strip()
            if not 1 <= len(prompt) <= 320:
                raise ValueError
            prompt.encode("utf8")
        except (ValueError, TypeError, RecursionError):
            return self.send_json(
                {"error": "Expected one prompt of 1–320 characters."}, 400
            )
        with self.server.lock:
            scores = self.server.index.score(prompt)
        return self.send_json({"model": MODEL, "cosines": scores})


def serve(index, port):
    server = ThreadingHTTPServer(("127.0.0.1", port), LabHandler)
    server.host = "127.0.0.1:" + str(server.server_port)
    server.origin = "http://" + server.host
    server.lock = Lock()
    server.index = index
    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=ROOT / ".cache")
    parser.add_argument("--port", type=int, default=8341)
    args = parser.parse_args()
    with serve(Index(args.cache), args.port) as app:
        print(
            f"Open {app.origin}/linkops/?local=1 and select local MiniLM. Stop with Ctrl+C.",
            flush=True,
        )
        try:
            app.serve_forever()
        except KeyboardInterrupt:
            pass
