import itertools
import math
import unittest

import numpy as np

from scripts.phone_alignment import attach_comparison_timing, ctc_align, playback_window
from scripts.phone_metrics import greedy_decode


PHONES = ["<blank>", "aa", "mm", "ii"]


def emissions(frame_ids, vocabulary=4):
    probabilities = np.full((len(frame_ids), vocabulary), 0.05)
    for frame, token in enumerate(frame_ids):
        probabilities[frame, token] = 1 - 0.05 * (vocabulary - 1)
    return np.log(probabilities)


class PhoneAlignmentTests(unittest.TestCase):
    def test_viterbi_scores_match_exhaustive_ctc_paths_including_repeats(self):
        probabilities = np.random.default_rng(23).uniform(0.1, 1, (4, 3))
        log_probs = np.log(probabilities / probabilities.sum(axis=1, keepdims=True))
        best_scores = {}
        for path in itertools.product(range(3), repeat=4):
            target = tuple(greedy_decode(path))
            score = sum(log_probs[frame, token] for frame, token in enumerate(path))
            best_scores[target] = max(score, best_scores.get(target, -math.inf))
        for length in range(4):
            for target in itertools.product((1, 2), repeat=length):
                with self.subTest(target=target):
                    result = ctc_align(log_probs, list(target), PHONES[:3], 2)
                    if target not in best_scores:
                        self.assertEqual(result["status"], "unavailable")
                        continue
                    self.assertEqual(result["status"], "aligned")
                    self.assertAlmostEqual(result["log_score"], best_scores[target], places=12)
                    self.assertEqual([s["token_id"] for s in result["segments"]], list(target))
                    for segment in result["segments"]:
                        self.assertLess(segment["start_sec"], segment["end_sec"])
                        self.assertGreaterEqual(segment["start_sec"], 0)
                        self.assertLessEqual(segment["end_sec"], 2)

    def test_repeated_targets_require_a_blank_and_remain_separate(self):
        result = ctc_align(emissions([1, 0, 1]), [1, 1], PHONES, 3)
        self.assertEqual([(s["start_sec"], s["end_sec"]) for s in result["segments"]], [(0, 1), (2, 3)])
        impossible = ctc_align(emissions([1, 1]), [1, 1], PHONES, 2)
        self.assertEqual(impossible["reason"], "insufficient_frames")
        self.assertIsNone(impossible["log_score"])

    def test_reference_conflict_is_exposed_instead_of_treated_as_correct(self):
        result = ctc_align(emissions([1, 1, 1]), [2], PHONES, 1)
        self.assertEqual(result["status"], "aligned")
        self.assertTrue(result["segments"][0]["requires_review"])
        self.assertIn("forced_target_conflict", result["segments"][0]["review_reasons"])

    def test_impossible_zero_probability_path_returns_explicit_unavailability(self):
        with np.errstate(divide="ignore"):
            log_probs = np.log([[1, 0, 0, 0], [1, 0, 0, 0]])
        result = ctc_align(log_probs, [1], PHONES, 1)
        self.assertEqual(result["reason"], "no_finite_path")
        self.assertEqual(result["segments"], [])

    def test_invalid_emissions_targets_and_durations_are_rejected(self):
        for invalid in (np.ones((3, 4)), np.full((3, 4), np.nan)):
            with self.assertRaises(ValueError):
                ctc_align(invalid, [1], PHONES, 1)
        for target in ([0], [4], [-1], [True]):
            with self.assertRaises(ValueError):
                ctc_align(emissions([1]), target, PHONES, 1)
        for duration in (0, -1, math.nan):
            with self.assertRaises(ValueError):
                ctc_align(emissions([1]), [1], PHONES, duration)

    def test_deletion_has_no_observed_time_even_when_reference_can_be_forced(self):
        log_probs = emissions([1, 0, 0, 3])
        observed = ctc_align(log_probs, [1, 3], PHONES, 1)
        reference = ctc_align(log_probs, [1, 2, 3], PHONES, 1)
        compared = {"alignment": [{"reference": "aa", "predicted": "aa", "operation": "match"},
                                   {"reference": "mm", "predicted": None, "operation": "deletion"},
                                   {"reference": "ii", "predicted": "ii", "operation": "match"}]}
        result = attach_comparison_timing(compared, observed, reference, 1)
        deletion = result["alignment"][1]
        self.assertEqual(reference["status"], "aligned")
        self.assertIsNone(deletion["start_sec"])
        self.assertIsNone(deletion["end_sec"])
        self.assertIsNone(deletion["confidence"])
        self.assertEqual(deletion["reference_index"], 1)
        self.assertIsNone(deletion["predicted_index"])
        self.assertEqual(deletion["timing_source"], "observed_neighbor_context")
        self.assertAlmostEqual(deletion["playback"]["start_sec"], 0.13)
        self.assertAlmostEqual(deletion["playback"]["end_sec"], 0.87)
        self.assertTrue(deletion["requires_review"])
        self.assertFalse(result["pronunciation_assessed"])

    def test_blank_only_recognition_produces_context_not_spoken_phone_times(self):
        log_probs = emissions([0, 0])
        compared = {"alignment": [{"reference": "aa", "predicted": None, "operation": "deletion"}]}
        result = attach_comparison_timing(compared, ctc_align(log_probs, [], PHONES, 1),
                                          ctc_align(log_probs, [1], PHONES, 1), 1)
        self.assertIsNone(result["alignment"][0]["start_sec"])
        self.assertEqual(result["alignment"][0]["playback"], {"start_sec": 0, "end_sec": 1})

    def test_insertions_keep_observed_indices_and_playback_within_clip(self):
        log_probs = emissions([1, 2, 3])
        compared = {"alignment": [{"reference": None, "predicted": "aa", "operation": "insertion"},
                                   {"reference": "mm", "predicted": "mm", "operation": "match"},
                                   {"reference": None, "predicted": "ii", "operation": "insertion"}]}
        result = attach_comparison_timing(compared, ctc_align(log_probs, [1, 2, 3], PHONES, 1),
                                          ctc_align(log_probs, [2], PHONES, 1), 1)
        self.assertEqual([r["reference_index"] for r in result["alignment"]], [None, 0, None])
        self.assertEqual([r["predicted_index"] for r in result["alignment"]], [0, 1, 2])
        self.assertEqual(result["alignment"][0]["playback"]["start_sec"], 0)
        self.assertEqual(result["alignment"][-1]["playback"]["end_sec"], 1)
        with self.assertRaises(ValueError):
            playback_window(1, 0, 1)
