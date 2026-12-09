import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.check_checkpoint import sha256
from scripts.run_av_evaluation import (
    audit_test_split, check_test_bundle, evaluate, evaluation_plans_match, frozen_plan,
)


def row(sample_id, speaker, split="test", number=2):
    return {"id": sample_id, "speaker_id": speaker, "split": split,
            "source_tar": f"VS{number}.tar", "label_tar": f"VL{number}.tar"}


class EvaluationTests(unittest.TestCase):
    def test_path_aliases_match_without_allowing_model_or_data_changes(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            run, alias, other = root / "Run", root / "run-alias", root / "other-run"
            run.mkdir()
            other.mkdir()
            alias.symlink_to(run, target_is_directory=True)
            saved = {"run_dir": str(run), "head_sha256": "selected-head",
                     "development_manifest_sha256": "development", "selected_epoch": 8}
            current = {**saved, "run_dir": str(alias)}
            self.assertTrue(evaluation_plans_match(saved, current))
            self.assertFalse(evaluation_plans_match(saved, {**current, "head_sha256": "changed"}))
            self.assertFalse(evaluation_plans_match(saved, {
                **current, "development_manifest_sha256": "changed"}))
            self.assertFalse(evaluation_plans_match(saved, {**current, "run_dir": str(other)}))

    def test_evaluator_reads_frozen_head_and_writes_measured_test_metrics(self):
        import numpy as np
        import torch
        from torch import nn

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            run, development, bundle, features = [root / name for name in ("run", "development", "test", "features")]
            for directory in (run, development, bundle, features):
                directory.mkdir()
            development_manifest = development / "manifest.jsonl"
            development_manifest.write_text(json.dumps(row("development_0001", "development", "train")) + "\n")
            phones = ["<blank>", "aa", "mm"]
            sample = {**row("unseen_0001", "unseen"), "phones": ["aa", "mm"],
                      "phone_ids": [1, 2], "phone_label_source": "unit_test_fixture"}
            manifest = bundle / "manifest.jsonl"
            manifest.write_text(json.dumps(sample) + "\n")
            labels = {"phones": phones, "blank_id": 0, "label_source": "unit_test_fixture"}
            (bundle / "meta.json").write_text(json.dumps(labels))
            cache = {"mode": "av", "manifest_sha256": sha256(manifest), "counts": {"test": 1},
                     "checkpoint_sha256": "fixture-upstream", "config_sha256": "fixture-config",
                     "feature_dim": 2, "visual_features": {"checkpoint_sha256": "fixture-visual"}}
            (features / "meta.json").write_text(json.dumps(cache))
            np.save(features / "unseen_0001.npy", np.array([[1, -1], [1, -1], [-1, 1]], dtype=np.float32))
            config = {"features": {**cache, "manifest_sha256": sha256(development_manifest)},
                      "phones": phones, "label_source": "unit_test_fixture"}
            (run / "config.json").write_text(json.dumps(config))
            (run / "summary.json").write_text(json.dumps({"feature_mode": "av", "best_epoch": 3,
                                                          "best_validation_per": 0.2}))
            head = nn.Sequential(nn.LayerNorm(2), nn.Linear(2, 3))
            with torch.no_grad():
                head[1].weight.copy_(torch.tensor([[0., 0.], [10., -10.], [-10., 10.]]))
                head[1].bias.zero_()
            checkpoint = run / "best.pt"
            torch.save({"state_dict": head.state_dict(), "config": config, "epoch": 3}, checkpoint)
            before = sha256(checkpoint)
            report = evaluate(run, bundle, features, development, root / "report.json", "cpu", 2)
            self.assertEqual(report["test"]["per"], 0)
            self.assertEqual(report["test"]["samples"], 1)
            self.assertEqual(report["test"]["reference_phones"], 2)
            self.assertEqual(report["plan"]["optimizer_updates"], 0)
            self.assertEqual(report["label_source"], "unit_test_fixture")
            self.assertEqual(sha256(checkpoint), before)
            self.assertEqual(json.loads((root / "report.json").read_text())["test"], report["test"])

    def test_partial_or_duration_filtered_bundle_cannot_be_called_full_test(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "manifests").mkdir()
            index = root / "manifests/olkavs_utterances.jsonl"
            index.write_text("index-fixture\n")
            (root / "manifest.jsonl").write_text("\n".join(json.dumps(r) for r in
                (row("r2_0001", "s2"), row("r3_0001", "s3", number=3))) + "\n")
            (root / "meta.json").write_text(json.dumps({"counts": {"test": 2}, "mouth_crops": 2}))
            preparation = {"splits": ["test"], "test_limit": 0, "video_limit": -1,
                           "min_seconds": 0, "max_seconds": 0, "index_sha256": sha256(index)}
            path = root / "preparation.json"
            with patch("scripts.run_av_evaluation.ROOT", root):
                path.write_text(json.dumps(preparation))
                self.assertEqual(len(check_test_bundle(root)), 2)
                path.write_text(json.dumps({**preparation, "test_limit": 1}))
                with self.assertRaisesRegex(ValueError, "all eligible"):
                    check_test_bundle(root)

    def test_audit_keeps_both_held_out_archives_separate(self):
        result = audit_test_split([row("record2_0001", "test2"), row("record3_0001", "test3", number=3)],
                                  [row("record1_0001", "development", split="train")])
        self.assertEqual(result["test_samples"], 2)
        self.assertEqual(result["source_archives"], {"VS2.tar": 1, "VS3.tar": 1})
        self.assertEqual(result["speaker_overlap"], [])

    def test_validation_or_mismatched_archive_cannot_be_reported_as_test(self):
        for candidate in (row("r_0001", "s", split="validation"), row("r_0001", "s", number=1),
                          {**row("r_0001", "s"), "label_tar": "VL3.tar"}):
            with self.assertRaises(ValueError):
                audit_test_split([candidate], [])
        with self.assertRaises(ValueError):
            audit_test_split([row("r_0001", "s"), row("r_0001", "s")], [])

    def test_speaker_and_recording_overlap_are_rejected(self):
        for development in ([row("other_0001", "same", split="train")],
                            [row("record_0002", "different", split="validation")]):
            with self.assertRaisesRegex(ValueError, "overlaps"):
                audit_test_split([row("record_0001", "same")], development)

    def test_plan_freezes_validation_selected_best_checkpoint(self):
        with tempfile.TemporaryDirectory() as folder:
            directory = Path(folder)
            manifest = directory / "manifest.jsonl"
            manifest.write_text("test-fixture-development-manifest\n")
            config = {"features": {"manifest_sha256": sha256(manifest),
                                   "checkpoint_sha256": "upstream", "visual_features": {
                                       "checkpoint_sha256": "visual"}}}
            (directory / "config.json").write_text(json.dumps(config))
            (directory / "summary.json").write_text(json.dumps({
                "feature_mode": "av", "best_epoch": 3, "best_validation_per": 0.2}))
            (directory / "best.pt").write_bytes(b"validation-selected-fixture")
            (directory / "last.pt").write_bytes(b"last-fixture")
            plan = frozen_plan(directory, directory)
            self.assertEqual(plan["head_sha256"], sha256(directory / "best.pt"))
            self.assertEqual(plan["selected_epoch"], 3)
            self.assertFalse(plan["test_used_for_model_selection"])
            self.assertEqual(plan["optimizer_updates"], 0)
            (directory / "last.pt").write_bytes(b"different-last-fixture")
            self.assertEqual(frozen_plan(directory, directory), plan)
            manifest.write_text("changed-development-manifest\n")
            with self.assertRaisesRegex(ValueError, "manifest differs"):
                frozen_plan(directory, directory)


if __name__ == "__main__":
    unittest.main()
