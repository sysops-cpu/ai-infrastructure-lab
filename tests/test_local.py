"""Exercise the loopback HTTP contract. No model download needed."""

import json
import sys
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "experiments"))
from local import serve


class IndexStub:
    def score(self, prompt):
        return {"example": len(prompt) / 320}


class LocalDemoTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = serve(IndexStub(), 0)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.thread.join()
        cls.server.server_close()

    def post(self, data, **headers):
        conn = HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)
        try:
            h = {
                "Content-Type": "application/json",
                "Origin": self.server.origin,
                **headers,
            }
            conn.request("POST", "/api/score", json.dumps(data), h)
            response = conn.getresponse()
            return response.status, response.read()
        finally:
            conn.close()

    def test_loopback_only(self):
        self.assertEqual(self.server.server_address[0], "127.0.0.1")
        status, _ = self.post({"prompt": "abc"}, Origin="https://example.org")
        self.assertEqual(status, 403)

    def test_validate_report(self):
        for value in [
            {},
            {"prompt": "   "},
            {"prompt": "x" * 321},
            {"prompt": 42},
            ["x"],
        ]:
            with self.subTest(value=value):
                self.assertEqual(self.post(value)[0], 400)

    def test_query_and_no_echo(self):
        status, body = self.post({"prompt": "FEC"})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["cosines"], {"example": 3 / 320})
        self.assertNotIn(b"FEC", body)

    def test_media_type(self):
        self.assertEqual(
            self.post({"prompt": "FEC"}, **{"Content-Type": "text/plain"})[0], 415
        )


if __name__ == "__main__":
    unittest.main()
