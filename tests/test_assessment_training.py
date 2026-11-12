import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import torch

from assessment_fixture import make_bundle, write_rows
from scripts.assessment_model import (
    AssessmentClassifier, classification_metrics, digest, feature_matrix, group_metrics,
    input_schema, load_bundle, load_classifier, object_digest,
)
from scripts.assessment_tracking import AssessmentTracker
from scripts.link_assessment_labels import link_labels
from scripts.train_assessment import LabelsNotReady, evaluate, make_parser, train


class MemoryRun:
    id = "synthetic-memory-only"
    url = "https://example.invalid/synthetic"

    def __init__(self):
        self.events, self.definitions, self.exits = [], [], []

    def define_metric(self, name, **kwargs):
        self.definitions.append((name, kwargs))

    def log(self, payload, **kwargs):
        self.events.append((payload, kwargs))

    def finish(self, exit_code=0):
        self.exits.append(exit_code)


class MemoryBackend:
    run = None

    def __init__(self):
        self.recording = MemoryRun()
        self.options = None

    def init(self, **kwargs):
        self.options = kwargs
        return self.recording

    @staticmethod
    def Table(**kwargs):
        return kwargs


class AssessmentTrainingTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="malbom-assessment-test-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.bundle = make_bundle(self.root)
        torch.set_num_threads(1)

    def args(self, *extra):
        return make_parser().parse_args(["--bundle", str(self.bundle), "--output", str(self.root / "run"),
                                        "--device", "cpu", "--threads", "1", "--epochs", "12",
                                        "--batch-size", "8", "--lr", "0.03", *extra])

    def mutate_npz(self, relative, change):
        path = self.bundle / relative
        with np.load(path, allow_pickle=False) as archive:
            arrays = {key: archive[key] for key in archive.files}
        change(arrays)
        np.savez_compressed(path, **arrays)

    def test_loader_excludes_unreviewed_draft_and_unassessable(self):
        splits, _, report = load_bundle(self.bundle)
        self.assertEqual(report["counts"], {"train": 24, "validation": 12})
        self.assertEqual(report["total_events"], 54)
        self.assertTrue(report["assessment_training_ready"])
        self.assertEqual(set(splits["train"]["y"]), {0, 1})
        self.assertTrue(all(event["event_index"] < 6 for split in splits.values() for event in split["events"]))
        self.assertFalse({e["speaker_id"] for e in splits["train"]["events"]} &
                         {e["speaker_id"] for e in splits["validation"]["events"]})

    def test_zero_labels_blocks_optimizer_output_and_wandb(self):
        other = self.root / "empty"
        other.mkdir()
        empty = make_bundle(other, reviewed=False)
        args = self.args("--bundle", str(empty), "--wandb")
        with patch("scripts.train_assessment.torch.optim.AdamW") as optimizer, \
                patch("scripts.train_assessment.torch.cuda.is_available") as cuda:
            factory = unittest.mock.Mock()
            with self.assertRaises(LabelsNotReady):
                train(args, tracker_factory=factory)
            factory.assert_not_called()
            optimizer.assert_not_called()
            cuda.assert_not_called()
        self.assertFalse(args.output.exists())
        args.check_only = True
        self.assertFalse(train(args)["assessment_training_ready"])

    def test_cli_readiness_has_distinct_exit_and_no_output_directory(self):
        empty_root = self.root / "empty"
        empty_root.mkdir()
        empty = make_bundle(empty_root, reviewed=False)
        result = subprocess.run([sys.executable, "-m", "scripts.train_assessment", "--bundle", str(empty),
                                 "--output", str(self.root / "blocked"), "--check-only", "--wandb"],
                                capture_output=True, text=True, timeout=45)
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertFalse(json.loads(result.stdout)["assessment_training_ready"])
        self.assertFalse((self.root / "blocked").exists())

    def test_test_split_and_speaker_leakage_are_rejected_even_if_unlabeled(self):
        events_path, samples_path = self.bundle / "events.jsonl", self.bundle / "utterances.jsonl"
        original_events, original_samples = events_path.read_bytes(), samples_path.read_bytes()
        original_meta = (self.bundle / "meta.json").read_bytes()
        for mode in ("test", "overlap"):
            with self.subTest(mode=mode):
                events = [json.loads(line) for line in original_events.splitlines()]
                samples = [json.loads(line) for line in original_samples.splitlines()]
                for row in [*events, *samples]:
                    if row["split"] == "validation":
                        if mode == "test":
                            row["split"] = "test"
                        else:
                            row["speaker_id"] = "train_speaker_0"
                write_rows(events_path, events)
                write_rows(samples_path, samples)
                meta = json.loads(original_meta)
                meta["label_identity"]["source_utterances_sha256"] = digest(samples_path.read_bytes())
                meta["label_bundle_id"] = object_digest(meta["label_identity"])
                (self.bundle / "meta.json").write_text(json.dumps(meta))
                with self.assertRaisesRegex(ValueError, "test data|speaker crosses"):
                    load_bundle(self.bundle)

    def test_validation_loss_mask_tampering_is_rejected(self):
        self.mutate_npz("features/validation_synthetic_0.npz",
                        lambda arrays: arrays["assessment_loss_mask"].fill(True))
        with self.assertRaisesRegex(ValueError, "mask"):
            load_bundle(self.bundle)

    def test_events_cannot_change_a_reviewed_csv_label(self):
        path = self.bundle / "events.jsonl"
        rows = [json.loads(line) for line in path.read_text().splitlines()]
        rows[0]["assessment_label"] = "needs_practice"
        write_rows(path, rows)
        with self.assertRaisesRegex(ValueError, "CSV"):
            load_bundle(self.bundle)

    def test_earlier_reviewed_labels_survive_incremental_blank_csv(self):
        source_csv = self.root / "synthetic_source/review_queue.csv"
        import csv
        with source_csv.open(encoding="utf-8-sig", newline="") as stream:
            rows = list(csv.DictReader(stream))
        for row in rows:
            row.update(assessment_label="", reviewed="False", annotator_id="")
        with source_csv.open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
            writer.writeheader()
            writer.writerows(rows)
        version = self.root / "incremental"
        link_labels(self.bundle, source_csv, version)
        self.assertEqual(load_bundle(version)[2]["counts"], {"train": 24, "validation": 12})

    def test_inputs_mask_missing_phones_and_exclude_reviewed_labels_and_times(self):
        meta = json.loads((self.bundle / "meta.json").read_text())
        with np.load(self.bundle / "features/train_synthetic_0.npz") as archive:
            arrays = {key: archive[key] for key in archive.files}
        original = feature_matrix(arrays, meta)
        arrays["assessment_targets"][:] = 123
        arrays["reviewed_intervals"][:] = 999
        arrays["observed_mean"][4] = 9999  # deletion: no observed phone
        arrays["observed_std"][4] = 9999
        np.testing.assert_array_equal(feature_matrix(arrays, meta), original)
        arrays["predicted_ids"][4] = 0
        with self.assertRaisesRegex(ValueError, "phoneme IDs"):
            feature_matrix(arrays, meta)

    def test_normalization_uses_labeled_training_only_and_constant_columns_stay_finite(self):
        splits, _, _ = load_bundle(self.bundle)
        train_x = torch.from_numpy(splits["train"]["x"])
        model = AssessmentClassifier(train_x.shape[1])
        model.fit_normalization(train_x)
        torch.testing.assert_close(model.input_mean, train_x.mean(0))
        self.assertTrue((model.input_scale > 0).all())
        old_mean = model.input_mean.clone()
        model(torch.full_like(train_x, 1e6))
        torch.testing.assert_close(model.input_mean, old_mean)

    def test_training_decreases_loss_and_reloads_identical_predictions_without_upstream_changes(self):
        protected = {p: digest(p.read_bytes()) for p in self.root.rglob("*") if p.is_file()}
        args = self.args()
        with contextlib.redirect_stdout(io.StringIO()):
            summary = train(args)
        self.assertEqual(summary["state"], "completed")
        self.assertEqual(summary["optimizer_steps"], 36)
        self.assertEqual(summary["upstream_optimizer_updates"], 0)
        self.assertTrue(summary["synthetic_data"])
        self.assertTrue(all(digest(p.read_bytes()) == value for p, value in protected.items()))
        history = [json.loads(line) for line in (args.output / "metrics.jsonl").read_text().splitlines()]
        self.assertLess(history[-1]["train/loss"], history[0]["train/loss"])
        splits, meta, audit = load_bundle(self.bundle)
        model, checkpoint = load_classifier(args.output / "best.pt", expected_schema=input_schema(meta))
        metrics, _, predictions = evaluate(model, splits["validation"], "cpu", 5, 0.5)
        saved = [json.loads(line) for line in (args.output / "best_validation_predictions.jsonl").read_text().splitlines()]
        np.testing.assert_allclose(predictions, [row["practice_probability"] for row in saved], atol=1e-7)
        self.assertEqual(metrics["macro_f1"], summary["best_validation_macro_f1"])
        self.assertEqual(checkpoint["config"]["input_content_id"], audit["input_content_id"])
        torch.testing.assert_close(model.input_mean, torch.from_numpy(splits["train"]["x"]).mean(0))
        self.assertTrue(all(not name.startswith("encoder") for name in checkpoint["state_dict"]))
        self.assertEqual(len(checkpoint["optimizer_state_dict"]["param_groups"][0]["params"]), 2)
        with self.assertRaises(FileExistsError):
            train(args)
        wrong = {**input_schema(meta), "phones": ["<blank>", "other"]}
        with self.assertRaisesRegex(ValueError, "schema"):
            load_classifier(args.output / "best.pt", expected_schema=wrong)

    def test_validation_and_excluded_training_features_cannot_change_optimizer_or_normalization(self):
        args = self.args("--epochs", "2")
        with contextlib.redirect_stdout(io.StringIO()):
            train(args)
        first, _ = load_classifier(args.output / "last.pt")
        def alter_validation(arrays):
            arrays["context_mean"][:] = 10000
        def alter_excluded(arrays):
            arrays["context_mean"][6:] = 20000
        for number in range(2):
            self.mutate_npz(f"features/validation_synthetic_{number}.npz", alter_validation)
        for number in range(4):
            self.mutate_npz(f"features/train_synthetic_{number}.npz", alter_excluded)
        args.output = self.root / "changed_validation"
        with contextlib.redirect_stdout(io.StringIO()):
            train(args)
        second, _ = load_classifier(args.output / "last.pt")
        for name, value in first.state_dict().items():
            torch.testing.assert_close(value, second.state_dict()[name], rtol=0, atol=0)

    def test_missing_one_validation_class_blocks_training(self):
        import csv
        source = self.root / "synthetic_source"
        with (source / "review_queue.csv").open(encoding="utf-8-sig", newline="") as stream:
            rows = list(csv.DictReader(stream))
        for row in rows:
            if row["split"] == "validation" and row["assessment_label"] == "needs_practice":
                row["reviewed"] = "False"
        path = self.root / "one_class.csv"
        with path.open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
            writer.writeheader()
            writer.writerows(rows)
        linked = self.root / "one_class"
        link_labels(source, path, linked)
        with self.assertRaises(LabelsNotReady) as error:
            train(self.args("--bundle", str(linked)))
        self.assertIn("missing_reviewed_validation_needs_practice", error.exception.report["training_blockers"])

    def test_nonfinite_features_and_outputs_inside_ctc_directory_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "outside"):
            train(self.args("--output", str(self.root / "frozen_ctc/new_run")))
        self.mutate_npz("features/train_synthetic_0.npz", lambda arrays: arrays["context_mean"].fill(np.nan))
        with self.assertRaisesRegex(ValueError, "finite"):
            load_bundle(self.bundle)

    def test_mlp_training_checkpoint_and_invalid_hyperparameters(self):
        args = self.args("--hidden-dim", "8", "--epochs", "2")
        with contextlib.redirect_stdout(io.StringIO()):
            train(args)
        model, saved = load_classifier(args.output / "last.pt")
        self.assertEqual(saved["config"]["architecture"], "mlp")
        self.assertEqual(len(list(model.parameters())), 4)
        for value in (0, float("nan"), float("inf")):
            args.lr = value
            with self.assertRaises(ValueError):
                train(args)

    def test_new_wandb_run_records_epoch_metrics_and_aggregate_tables(self):
        backend = MemoryBackend()
        factory = lambda **kwargs: AssessmentTracker(**kwargs, backend=backend)
        args = self.args("--epochs", "2", "--wandb")
        with patch.dict(os.environ, {}, clear=True), patch("scripts.assessment_tracking.load_environment"), \
                contextlib.redirect_stdout(io.StringIO()):
            train(args, tracker_factory=factory)
        self.assertEqual(backend.options["resume"], "never")
        self.assertEqual(backend.options["job_type"], "pronunciation-assessment")
        self.assertEqual(backend.options["project"], "malbom-assessment")
        self.assertNotEqual(backend.options["id"], "ie1a4ece")
        self.assertEqual(len(backend.recording.events), 2)
        payload, options = backend.recording.events[-1]
        self.assertEqual(options["step"], 2)
        self.assertEqual(payload["assessment/epoch"], 2)
        for key in ("loss", "accuracy", "macro_f1", "practice_recall", "false_alarm_rate"):
            self.assertIn(f"validation/{key}", payload)
        self.assertEqual(sum(row[2] for row in payload["analysis/validation_confusion_matrix"]["data"]), 12)
        self.assertIn("analysis/validation_target_phones", payload)
        self.assertEqual(backend.recording.exits, [0])

    def test_inherited_ctc_run_identity_is_rejected_before_remote_init(self):
        backend = MemoryBackend()
        with patch.dict(os.environ, {"WANDB_RUN_ID": "ie1a4ece"}, clear=True), \
                patch("scripts.assessment_tracking.load_environment"):
            with self.assertRaisesRegex(ValueError, "inherited"):
                AssessmentTracker(config={}, output=self.root, backend=backend)
        self.assertIsNone(backend.options)

    def test_upload_failure_keeps_local_checkpoint_but_marks_run_failed(self):
        backend = MemoryBackend()
        factory = lambda **kwargs: AssessmentTracker(**kwargs, backend=backend)
        args = self.args("--wandb", "--epochs", "2")
        with patch.dict(os.environ, {}, clear=True), patch("scripts.assessment_tracking.load_environment"), \
                patch.object(backend.recording, "log", side_effect=RuntimeError("synthetic upload failure")), \
                contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(RuntimeError, "upload failure"):
                train(args, tracker_factory=factory)
        self.assertTrue((args.output / "last.pt").is_file())
        self.assertFalse((args.output / "summary.json").exists())
        self.assertEqual(json.loads((args.output / "status.json").read_text())["state"], "failed")
        self.assertEqual(backend.recording.exits, [1])


class AssessmentMetricTests(unittest.TestCase):
    def test_confusion_rates_and_macro_f1(self):
        # TN=2, FP=1, FN=1, TP=2.
        metrics = classification_metrics([0, 0, 0, 1, 1, 1], [0.1, 0.2, 0.9, 0.3, 0.5, 0.8])
        self.assertAlmostEqual(metrics["accuracy"], 2/3)
        self.assertAlmostEqual(metrics["macro_f1"], 2/3)
        self.assertAlmostEqual(metrics["practice_recall"], 2/3)
        self.assertAlmostEqual(metrics["false_alarm_rate"], 1/3)
        self.assertEqual(metrics["true_practice"], 2)

    def test_single_class_phone_groups_report_undefined_rates_as_null(self):
        grouped = group_metrics([{"target_phone": "aa"}, {"target_phone": None}], [0, 1], [0.1, 0.8], "target_phone")
        by_phone = {row["target_phone"]: row for row in grouped}
        self.assertIsNone(by_phone["aa"]["practice_recall"])
        self.assertIsNone(by_phone["<none>"]["false_alarm_rate"])
        self.assertTrue(all(row["macro_f1"] is None for row in grouped))
        for y, p in (([0.0], [0.2]), ([0], [float("nan")]), ([], []), ([2], [0.5])):
            with self.assertRaises(ValueError):
                classification_metrics(y, p)


if __name__ == "__main__":
    unittest.main()
