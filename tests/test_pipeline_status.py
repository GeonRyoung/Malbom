import tempfile
import subprocess
import sys
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.pipeline_status import read_status, write_status
from scripts.run_av_training import main, run_module, wait_for_preparation_worker


class PipelineStatusTests(unittest.TestCase):
    def test_tracking_import_failure_stops_before_feature_preparation(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            with patch("scripts.run_av_training.ROOT", root), \
                    patch("scripts.run_av_training.load_environment"), \
                    patch("scripts.run_av_training.load_wandb_backend", side_effect=RuntimeError("bad protobuf")), \
                    patch("scripts.run_av_training.run_module") as run, \
                    patch("scripts.run_av_training.wait_for_preparation_worker") as wait, \
                    patch.object(sys, "argv", ["run_av_training"]):
                with self.assertRaisesRegex(RuntimeError, "bad protobuf"):
                    main()
            run.assert_not_called()
            wait.assert_not_called()

    def test_visual_conversion_uses_its_separate_python_environment(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "checkpoints").mkdir()
            (root / "checkpoints/lrs2_lip_model.zip").touch()
            with patch("scripts.run_av_training.ROOT", root), \
                    patch("scripts.run_av_training.os.chdir"), \
                    patch("scripts.run_av_training.subprocess.run") as install, \
                    patch("scripts.run_av_training.run_module", side_effect=RuntimeError("conversion probe")) as run, \
                    patch.object(sys, "argv", ["run_av_training", "--no-wandb"]):
                with self.assertRaisesRegex(RuntimeError, "conversion probe"):
                    main()
            install.assert_called_once_with(["bash", "scripts/install_visual_conversion.sh"],
                                            cwd=root, check=True)
            self.assertEqual(run.call_args.args[0], "convert_visual_frontend")
            self.assertEqual(run.call_args.kwargs["python"], root / ".venv-visual-conversion/bin/python")

    def test_failing_child_keeps_its_error_output_in_the_pipeline_log(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            original_popen = subprocess.Popen

            def failing_child(command, **kwargs):
                return original_popen(
                    [sys.executable, "-c", "print('child failure details', flush=True); raise SystemExit(7)"],
                    **kwargs,
                )

            with patch("scripts.run_av_training.ROOT", root):
                with patch("scripts.run_av_training.STATUS_PATH", root / "status.json"):
                    with patch("scripts.run_av_training.subprocess.Popen", side_effect=failing_child):
                        with self.assertRaises(subprocess.CalledProcessError) as raised:
                            run_module("prepare_phone_data")
            self.assertEqual(raised.exception.returncode, 7)
            self.assertIn("child failure details", (root / "reports/local/av_pipeline.log").read_text())

    def test_gpu_pipeline_waits_for_shared_bundle_completion(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            bundle = root / "bundle"
            worker = root / ".bundle.worker.json"
            pipeline = root / "pipeline.json"
            write_status(worker, "running")
            sleeps = []

            def finish_preparation(seconds):
                sleeps.append(seconds)
                if len(sleeps) == 2:
                    bundle.mkdir()

            with patch("scripts.run_av_training.ROOT", root):
                with patch("scripts.run_av_training.STATUS_PATH", pipeline):
                    with patch("scripts.run_av_training.time.sleep", side_effect=finish_preparation):
                        self.assertTrue(wait_for_preparation_worker(bundle))
            self.assertEqual(len(sleeps), 2)
            self.assertEqual(read_status(pipeline)["stage"], "prepare_phone_data")
            self.assertEqual(read_status(pipeline)["state"], "waiting")

    def test_stopped_worker_allows_preparation_resume(self):
        with tempfile.TemporaryDirectory() as folder:
            bundle = Path(folder) / "bundle"
            write_status(bundle.with_name(".bundle.worker.json"), "failed", returncode=1)
            self.assertFalse(wait_for_preparation_worker(bundle))

    def test_delayed_worker_heartbeat_keeps_waiting_for_completed_data(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            bundle = root / "bundle"
            pipeline = root / "pipeline.json"
            write_status(bundle.with_name(".bundle.worker.json"), "running", updated_at=time.time() - 180)
            with patch("scripts.run_av_training.ROOT", root):
                with patch("scripts.run_av_training.STATUS_PATH", pipeline):
                    with patch("scripts.run_av_training.time.sleep", side_effect=lambda seconds: bundle.mkdir()):
                        self.assertTrue(wait_for_preparation_worker(bundle))
            self.assertEqual(read_status(pipeline)["state"], "waiting")
            self.assertGreaterEqual(read_status(pipeline)["worker_heartbeat_age_seconds"], 180)


if __name__ == "__main__":
    unittest.main()
