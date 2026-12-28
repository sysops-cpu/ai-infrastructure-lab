"""The public screening run refuses unpinned data or incomplete splits."""

import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "experiments"))
from scope import dataset, extract


class TestCorpus(unittest.TestCase):
    def setUp(self):
        self.rows = {
            "test": [[f"example {i}", str(i // 30)] for i in range(4500)],
            "oos_test": [["example", "oos"]] * 1000,
            "train": [["excluded", "other"]],
        }

    def test_splits_and_repetitions(self):
        data = extract(self.rows)
        self.assertEqual(set(data), {"test", "oos_test"})
        self.assertEqual(len(data["oos_test"]), 1000)
        self.assertEqual(data["test"][-1], "example 4499")

    def test_missing_rows_wrong_labels_and_empty_text(self):
        for field, bad in (("test", ["hello", "other"]), ("oos_test", ["", "oos"])):
            rows = {k: v.copy() for k, v in self.rows.items()}
            rows[field][0] = bad
            with self.assertRaises(ValueError):
                extract(rows)
        self.rows["test"].pop()
        with self.assertRaises(ValueError):
            extract(self.rows)

    def test_corrupt_cache_is_rejected_before_parsing(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "clinc-full-828f809.json").write_bytes(b"not a dataset")
            with self.assertRaisesRegex(ValueError, "Unexpected CLINC150"):
                dataset(Path(d))
