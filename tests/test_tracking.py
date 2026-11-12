import json
import tempfile
import unittest
from unittest.mock import patch

from scripts.experiment_tracking import ExperimentTracker, load_wandb_backend
from scripts.phone_metrics import PhoneMetrics, greedy_decode
from scripts.sync_epoch_metrics import sync_epoch_metrics


class RecordingRun:
    id = "local-test"
    url = "https://example.invalid/test-only"

    def __init__(self):
        self.events, self.definitions = [], []
        self.finished = False

    def log(self, event):
        self.events.append(event)

    def define_metric(self, name, **kwargs):
        self.definitions.append((name, kwargs))

    def finish(self, exit_code=0):
        self.finished = True


class RecordingBackend:
    """In-memory test sink. No SDK import, authentication, or network calls."""

    def __init__(self):
        self.run = RecordingRun()
        self.options = None

    def init(self, **kwargs):
        self.options = kwargs
        return self.run

    @staticmethod
    def Table(**kwargs):
        return kwargs


class TrackingTests(unittest.TestCase):
    def test_installed_but_incompatible_sdk_preserves_the_import_error(self):
        error = ImportError("cannot import name 'Imports' from wandb.proto.wandb_telemetry_pb2")
        with patch("scripts.experiment_tracking.importlib.import_module", side_effect=error):
            with self.assertRaisesRegex(RuntimeError, "wandb/protobuf compatibility") as raised:
                load_wandb_backend()
        self.assertIs(raised.exception.__cause__, error)
        self.assertIn("cannot import name 'Imports'", str(raised.exception))

    def test_missing_sdk_has_an_installation_message(self):
        error = ModuleNotFoundError("No module named 'wandb'", name="wandb")
        with patch("scripts.experiment_tracking.importlib.import_module", side_effect=error):
            with self.assertRaisesRegex(RuntimeError, "W&B is missing"):
                load_wandb_backend()

    def test_blank_separates_repeated_phones(self):
        self.assertEqual(greedy_decode([2, 2, 0, 2, 2, 0]), [2, 2])

    def test_padding_is_excluded_from_decoding_and_blank_ratio(self):
        metrics = PhoneMetrics()
        metrics.update([2], [0, 2, 0, 3, 4], speaker_id="a", output_length=3)
        result = metrics.summary()
        self.assertEqual(result["per"], 0)
        self.assertAlmostEqual(result["blank_ratio"], 2 / 3)

    def test_per_uses_corpus_phone_counts_not_mean_of_utterance_rates(self):
        metrics = PhoneMetrics()
        metrics.update([1], [2], speaker_id="a")
        metrics.update([1, 2, 3], [1, 2, 3], speaker_id="b")
        self.assertEqual(metrics.summary()["per"], 0.25)
        self.assertEqual([row["per"] for row in metrics.speaker_rows()], [1.0, 0.0])

    def test_substitutions_deletions_and_insertions_are_separate(self):
        metrics = PhoneMetrics()
        metrics.update([1, 2, 3], [1, 4], speaker_id="a")
        metrics.update([1], [1, 2], speaker_id="a")
        result = metrics.summary()
        self.assertEqual(result["substitutions"], 1)
        self.assertEqual(result["deletions"], 1)
        self.assertEqual(result["insertions"], 1)
        self.assertEqual(result["per"], 0.75)

    def test_blank_only_output_is_not_a_correct_prediction(self):
        metrics = PhoneMetrics()
        metrics.update([1, 2], [0, 0, 0], speaker_id="a")
        self.assertEqual(metrics.summary()["per"], 1)
        self.assertEqual(metrics.summary()["deletions"], 2)

    def test_invalid_reference_or_length_cannot_produce_metrics(self):
        for reference, length in (([0], 1), ([], 1), ([1], 0), ([1], 5)):
            with self.assertRaises(ValueError):
                PhoneMetrics().update(reference, [1, 2], speaker_id="a", output_length=length)
        with self.assertRaises(ValueError):
            PhoneMetrics().summary()

    def test_offline_mode_has_no_cloud_url_and_logs_actual_values_locally(self):
        backend = RecordingBackend()
        with tempfile.TemporaryDirectory() as folder:
            tracker = ExperimentTracker(stage="test", config={}, backend=backend,
                                        mode="offline", output_dir=folder)
            tracker.train_step(optimizer_step=10, ctc_loss=1.25, learning_rate=1e-4)
            rows = [json.loads(line) for line in tracker.history.read_text().splitlines()]
            self.assertEqual(rows[0]["train/ctc_loss"], 1.25)
            self.assertEqual(backend.options["mode"], "offline")
            self.assertIsNone(tracker.url)
            tracker.finish()
            self.assertTrue(backend.run.finished)

    def test_full_validation_has_epoch_axis_and_analysis_tables(self):
        backend = RecordingBackend()
        metrics = PhoneMetrics()
        metrics.update([1, 2], [1, 3], speaker_id="a")
        with tempfile.TemporaryDirectory() as folder:
            tracker = ExperimentTracker(stage="test", config={}, backend=backend,
                                        mode="offline", output_dir=folder)
            tracker.validation_epoch(epoch=1, metrics=metrics, ctc_loss=0.5,
                                     train_ctc_loss=0.25, train_seconds=12.5)
            self.assertEqual(backend.run.events[0]["validation/per"], 0.5)
            self.assertEqual(backend.run.events[0]["trainer/epoch"], 1)
            self.assertEqual(backend.run.events[0]["train/epoch_ctc_loss"], 0.25)
            self.assertEqual(backend.run.events[0]["train/epoch_seconds"], 12.5)
            self.assertIn(("train/*", {"step_metric": "trainer/optimizer_step"}),
                          backend.run.definitions)
            for key in ("train/epoch_ctc_loss", "train/epoch_seconds", "validation/*"):
                self.assertIn((key, {"step_metric": "trainer/epoch"}), backend.run.definitions)
            self.assertIn("analysis/speakers", backend.run.events[1])
            self.assertIn("analysis/phone_confusions", backend.run.events[2])
            with self.assertRaises(ValueError):
                tracker.validation_epoch(epoch=1, metrics=metrics)

    def test_nan_and_rewinding_optimizer_step_are_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            tracker = ExperimentTracker(stage="test", config={}, backend=RecordingBackend(),
                                        mode="offline", output_dir=folder)
            with self.assertRaises(ValueError):
                tracker.train_step(optimizer_step=1, ctc_loss=float("nan"), learning_rate=1e-4)
            self.assertFalse(tracker.history.exists())
            tracker.train_step(optimizer_step=2, ctc_loss=1, learning_rate=1e-4)
            with self.assertRaises(ValueError):
                tracker.train_step(optimizer_step=1, ctc_loss=1, learning_rate=1e-4)

    def test_tensor_like_scalar_diagnostics_are_serialized_as_numbers(self):
        class Scalar:
            def item(self):
                return 0.75

        with tempfile.TemporaryDirectory() as folder:
            tracker = ExperimentTracker(stage="test", config={}, backend=RecordingBackend(),
                                        mode="offline", output_dir=folder)
            tracker.train_step(optimizer_step=1, ctc_loss=1, learning_rate=1e-4,
                               gradient_norm=Scalar())
            row = json.loads(tracker.history.read_text())
            self.assertEqual(row["train/gradient_norm"], 0.75)


class EpochSyncTests(unittest.TestCase):
    def setUp(self):
        from pathlib import Path

        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.directory = Path(self.temporary.name)
        self.path = "team/project/local-test"
        self.rows = [{"trainer/epoch": epoch, "train/epoch_ctc_loss": 1 / epoch,
                      "train/epoch_seconds": epoch * 10, "validation/per": 0.1 / epoch}
                     for epoch in range(1, 3)]
        (self.directory / "summary.json").write_text(json.dumps({"completed_epochs": 2}))
        (self.directory / "metrics.jsonl").write_text(
            "\n".join(json.dumps(r) for r in self.rows) + "\n")
        (self.directory / "metrics").mkdir()
        self.mirror = self.directory / "metrics/local-test.jsonl"
        self.mirror.write_text("\n".join(json.dumps(
            {"trainer/epoch": r["trainer/epoch"], "validation/per": r["validation/per"]}
        ) for r in self.rows) + "\n")

    def test_real_values_are_appended_to_same_run_and_repeat_is_skipped(self):
        backend = RecordingBackend()
        result = sync_epoch_metrics(self.directory, self.path, backend=backend)
        self.assertEqual(result["status"], "synced")
        self.assertEqual(backend.options["id"], "local-test")
        self.assertEqual(backend.options["resume"], "must")
        self.assertEqual(backend.options["entity"], "team")
        self.assertEqual(backend.options["project"], "project")
        self.assertEqual(backend.options["mode"], "online")
        self.assertEqual(backend.run.events, [
            {k: v for k, v in row.items() if not k.startswith("validation/")}
            for row in self.rows])
        backend2 = RecordingBackend()
        again = sync_epoch_metrics(self.directory, self.path, backend=backend2)
        self.assertEqual(again["status"], "already_synced")
        self.assertIsNone(backend2.options)

    def test_current_complete_logging_needs_no_backfill(self):
        self.mirror.write_text("\n".join(json.dumps(r) for r in self.rows) + "\n")
        backend = RecordingBackend()
        result = sync_epoch_metrics(self.directory, self.path, backend=backend)
        self.assertEqual(result["status"], "no_missing_metrics")
        self.assertIsNone(backend.options)

    def test_incomplete_history_or_run_identity_fails_before_upload(self):
        backend = RecordingBackend()
        with self.assertRaises(FileNotFoundError):
            sync_epoch_metrics(self.directory, "team/project/wrong-id", backend=backend)
        (self.directory / "summary.json").unlink()
        with self.assertRaisesRegex(ValueError, "finish successfully"):
            sync_epoch_metrics(self.directory, self.path, backend=backend)
        self.assertIsNone(backend.options)

    def test_failed_upload_does_not_leave_a_success_receipt(self):
        backend = RecordingBackend()
        with patch.object(backend.run, "log", side_effect=RuntimeError("upload error")):
            with self.assertRaisesRegex(RuntimeError, "upload error"):
                sync_epoch_metrics(self.directory, self.path, backend=backend)
        self.assertTrue(backend.run.finished)
        self.assertFalse((self.directory / "epoch_metric_sync.json").exists())


if __name__ == "__main__":
    unittest.main()
