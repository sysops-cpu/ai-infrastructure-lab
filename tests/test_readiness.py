"""The original service cannot pass through a later, unrelated experiment."""

import copy
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "experiments"))
import readiness
import verify
import wave_report


class Startup(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.trials = verify.read("readiness")
        cls.waves = verify.read("waves")

    def test_readiness_has_no_permission_to_repeat(self):
        result = readiness.verify(self.trials)
        self.assertEqual([result[k]["unsafe_open"] for k in readiness.ARMS], [3, 4])
        self.assertFalse(self.trials["repeat"])
        d = copy.deepcopy(self.trials)
        d["repeat"] = True
        self.assertRaises(ValueError, readiness.verify, d)

    def test_late_or_incomplete_admission_cannot_be_relabelled(self):
        extended = copy.deepcopy(self.trials["trials"][1]["start"])
        self.assertTrue(readiness.ready(extended))
        extended["elapsed_us"] = 15_000_001
        self.assertFalse(readiness.ready(extended))
        extended["probes"].pop()
        self.assertRaises(ValueError, readiness.ready, extended)

    def test_checks_do_not_delete_starts_or_skip_a_second_group(self):
        d = copy.deepcopy(self.trials)
        d["trials"][0]["different"].clear()
        self.assertRaises(ValueError, readiness.verify, d)
        self.assertRaises(ValueError, readiness.pack, self.trials["trials"][:-2])

    def test_two_implementations_reconstruct_both_wave_schedules(self):
        r = verify.wave_check(self.waves)
        self.assertEqual(
            [r[k]["arrivals"] for k in ["immediate", "serial"]], [136, 136]
        )
        self.assertEqual(len(r["serial"]["first_waves"]), 4)
        self.assertFalse(verify.read("readiness")["repeat"])

    def test_a_clock_that_omits_queueing_is_detected(self):
        group = copy.deepcopy(self.waves["blocks"][1]["waves"][0])
        row = next(t for t in group if t["position"] == 2)
        row["begin_us"] = 0
        self.assertRaises(ValueError, wave_report.check_wave, group, True)

    def test_missing_a_wave_or_mislabeling_the_model_is_an_error(self):
        data = copy.deepcopy(self.waves)
        data["blocks"][0]["launch"]["layers"] = 0
        self.assertRaises(ValueError, verify.wave_check, data)
        data = copy.deepcopy(self.waves)
        data["blocks"][4]["waves"].pop()
        self.assertRaises(ValueError, verify.wave_check, data)

    def test_no_release_when_drill_loses_the_time_budget(self):
        data = copy.deepcopy(self.waves)
        data["drills"]["stall"][2]["decision_us"] = 2_060_000
        self.assertFalse(verify.wave_check(data)["next_trial"])
