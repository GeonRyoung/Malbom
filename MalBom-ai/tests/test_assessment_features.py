import argparse
import tempfile
import unittest
from pathlib import Path

import numpy as np

from scripts.assessment_features import SCALAR_NAMES, extract_segment_features, pool
from scripts.phone_alignment import attach_comparison_timing, ctc_align
from scripts.phone_metrics import align_phones, greedy_decode
from scripts.prepare_assessment_features import choose_review_queue, prepare


PHONES = ["<blank>", "aa", "mm", "ii"]


def fixture(frame_ids, reference_ids, matrix=None):
    probabilities = np.full((len(frame_ids), 4), 0.05)
    for index, token in enumerate(frame_ids):
        probabilities[index, token] = 0.85
    log_probs = np.log(probabilities)
    predicted = greedy_decode(frame_ids)
    duration = float(len(frame_ids))
    observed = ctc_align(log_probs, predicted, PHONES, duration)
    reference = ctc_align(log_probs, reference_ids, PHONES, duration)
    comparison = {"alignment": []}
    for target, actual in align_phones([PHONES[x] for x in reference_ids], [PHONES[x] for x in predicted]):
        operation = "insertion" if target is None else "deletion" if actual is None else "match" if target == actual else "substitution"
        comparison["alignment"].append({"reference": target, "predicted": actual, "operation": operation})
    analysis = {"sample": {"duration_sec": duration}, "prediction": {"token_ids": predicted},
                "comparison": attach_comparison_timing(comparison, observed, reference, duration),
                "alignment": {"observed": observed, "reference": reference,
                              "reference_log_score_gap_per_frame": reference["mean_log_score"]-observed["mean_log_score"]
                              if reference["status"] == "aligned" else None}}
    matrix = np.asarray(matrix if matrix is not None else np.arange(2*len(frame_ids)).reshape(-1,2), dtype=np.float32)
    return matrix, log_probs, analysis


class AssessmentFeatureTests(unittest.TestCase):
    def test_mean_population_std_and_context_use_the_correct_frames(self):
        matrix, log_probs, analysis = fixture([1, 1, 0, 2], [1, 2], [[1,3],[3,5],[8,12],[10,14]])
        arrays, rows = extract_segment_features(matrix, log_probs, analysis, PHONES)
        np.testing.assert_allclose(arrays["observed_mean"][0], [2,4])
        np.testing.assert_allclose(arrays["observed_std"][0], [1,1])
        np.testing.assert_allclose(arrays["observed_std"][1], [0,0])
        np.testing.assert_allclose(arrays["context_mean"][0], matrix[:3].mean(axis=0))
        np.testing.assert_array_equal(arrays["observed_frame_bounds"], [[0,2],[3,4]])
        self.assertTrue(all(row["boundary_status"] == "estimated_unvalidated" for row in rows))

    def test_deletion_keeps_observed_features_missing_and_only_pools_context(self):
        matrix, log_probs, analysis = fixture([1,0,0,3], [1,2,3])
        arrays, rows = extract_segment_features(matrix, log_probs, analysis, PHONES)
        deleted = next(i for i,row in enumerate(rows) if row["operation"] == "deletion")
        self.assertFalse(arrays["observed_mask"][deleted])
        self.assertFalse(arrays["score_mask"][deleted])
        self.assertTrue(arrays["context_mask"][deleted])
        self.assertTrue(arrays["target_mask"][deleted])
        self.assertEqual(arrays["predicted_ids"][deleted], -1)
        np.testing.assert_array_equal(arrays["observed_frame_bounds"][deleted], [-1,-1])
        np.testing.assert_array_equal(arrays["observed_mean"][deleted], [0,0])
        self.assertIsNone(rows[deleted]["start_sec"])
        self.assertIsNone(rows[deleted]["assessment_label"])

    def test_insertion_has_no_target_and_competitor_excludes_blank(self):
        matrix, log_probs, analysis = fixture([1,2,3], [1,3])
        arrays, rows = extract_segment_features(matrix, log_probs, analysis, PHONES)
        inserted = next(i for i,row in enumerate(rows) if row["operation"] == "insertion")
        self.assertFalse(arrays["target_mask"][inserted])
        self.assertEqual(arrays["target_ids"][inserted], -1)
        self.assertTrue(arrays["observed_mask"][inserted])
        self.assertNotIn(arrays["competitor_ids"][inserted], [0,2])

    def test_model_differences_are_never_automatically_turned_into_assessment_labels(self):
        matrix, log_probs, analysis = fixture([1,3], [1,2])
        arrays, rows = extract_segment_features(matrix, log_probs, analysis, PHONES)
        self.assertEqual({row["operation"] for row in rows}, {"match", "substitution"})
        self.assertTrue((arrays["assessment_targets"] == -100).all())
        self.assertFalse(arrays["assessment_loss_mask"].any())
        self.assertTrue(all(row["assessment_label"] is None and not row["reviewed"] for row in rows))
        substitute = next(i for i,row in enumerate(rows) if row["operation"] == "substitution")
        self.assertLess(arrays["scalars"][substitute,SCALAR_NAMES.index("target_margin")],0)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/"features.npz"
            np.savez_compressed(path, **arrays)
            with np.load(path,allow_pickle=False) as saved:
                self.assertFalse(saved["assessment_loss_mask"].any())
                self.assertTrue(all(saved[key].dtype.kind != "O" for key in saved.files))

    def test_stale_alignment_or_invalid_features_cannot_be_pooled(self):
        matrix, log_probs, analysis = fixture([1,2], [1,2])
        analysis["prediction"]["token_ids"] = [3]
        with self.assertRaises(ValueError):
            extract_segment_features(matrix,log_probs,analysis,PHONES)
        with self.assertRaises(ValueError):
            pool(matrix,1,1)
        matrix[0,0] = np.nan
        with self.assertRaises(ValueError):
            extract_segment_features(matrix,log_probs,analysis,PHONES)

    def test_review_queue_spreads_candidates_over_speakers_without_labeling(self):
        events = [{"speaker_id":speaker,"split":"train","operation":"substitution","assessment_label":None}
                  for speaker in ("a","a","a","b","b","c")]
        selected = choose_review_queue(events,per_operation=3)
        self.assertEqual([row["speaker_id"] for row in selected], ["a","b","c"])
        self.assertTrue(all(row["assessment_label"] is None for row in selected))

    def test_existing_bundle_and_review_notes_are_preserved(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/"review_queue.csv"
            path.write_text("human review notes")
            with self.assertRaises(FileExistsError):
                prepare(argparse.Namespace(output=Path(folder)))
            self.assertEqual(path.read_text(), "human review notes")


if __name__ == "__main__":
    unittest.main()
