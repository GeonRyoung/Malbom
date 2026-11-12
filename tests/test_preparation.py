import io
import argparse
import json
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.check_checkpoint import compare_states, load_original_vocab
from scripts.check_runtime import validate_versions
from scripts.inventory_aihub import (
    discover_training_numbers, find_leakage, scan_archive, select_validation,
)
from scripts.verify_upstream import verify
from scripts.prepare_phone_data import choose_samples, prepare, video_frame_bounds, write_audio, write_mouth_frames


class PreparationTests(unittest.TestCase):
    def test_test_preparation_preserves_split_and_excludes_train_validation(self):
        import numpy as np
        import soundfile as sf

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            samples = np.sin(np.arange(14400, dtype=np.float32) / 8)
            data = io.BytesIO()
            sf.write(data, samples, 14400, format="WAV", subtype="FLOAT")
            with tarfile.open(root / "VS2.tar", "w") as archive:
                member = tarfile.TarInfo("test.wav")
                member.size = len(data.getvalue())
                archive.addfile(member, io.BytesIO(data.getvalue()))
            (root / "VL2.tar").touch()
            rows = [{"id": split, "speaker_id": split, "split": split,
                     "start_sec": 0, "end_sec": 1, "text": "가",
                     "source_tar": "VS2.tar", "label_tar": "VL2.tar", "audio_name": "test.wav"}
                    for split in ("train", "validation", "test")]
            index = root / "index.jsonl"
            index.write_text("\n".join(json.dumps(row) for row in rows))
            inventory = root / "inventory.json"
            inventory.write_text(json.dumps({"data_root": str(root)}))
            args = argparse.Namespace(output=root / "prepared", inventory=inventory, index=index,
                                      split=["test"], test_limit=0, train_limit=0, validation_limit=0,
                                      video_limit=0, train_archive=[], min_seconds=0, max_seconds=0,
                                      g2p_dir=root, resume=True)
            with patch("scripts.prepare_phone_data.load_g2p", return_value=lambda text: ["aa"]):
                meta = prepare(args)
            self.assertEqual(meta["counts"], {"test": 1})
            completed = [json.loads(line) for line in (args.output / "manifest.jsonl").read_text().splitlines()]
            self.assertEqual([row["split"] for row in completed], ["test"])
            self.assertFalse((args.output / "audio/train.wav").exists())
            args.output = root / "mixed"
            args.split = ["train", "test"]
            with self.assertRaisesRegex(ValueError, "test split separately"):
                prepare(args)

    def test_decoded_frame_rate_is_used_for_prepared_video_lengths(self):
        row = {"start_sec": 19.684716, "end_sec": 23.11546485260771,
               "fps": 30.0, "mouth_fps": 30000 / 1001}
        start, end = video_frame_bounds(row)
        self.assertEqual(end - start, 103)
        nominal_start, nominal_end = video_frame_bounds(row, fps=30)
        self.assertEqual(nominal_end - nominal_start, 102)

    def test_legacy_video_metadata_uses_its_annotation_frame_rate(self):
        self.assertEqual(video_frame_bounds({"start_sec": 1, "end_sec": 2, "fps": 30}), (30, 60))

    def test_missing_tail_boxes_exclude_only_the_affected_utterance(self):
        import numpy as np

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            label = [{"Bounding_box_info": {"Lip_bounding_box": {
                "xtl_ytl_xbr_ybr": [[5, 5, 40, 40]] * 5,
            }}}]
            with tarfile.open(root / "TL1.tar", "w") as archive:
                data = json.dumps(label).encode()
                member = tarfile.TarInfo("label.json")
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))
            with tarfile.open(root / "TS1.tar", "w") as archive:
                member = tarfile.TarInfo("video.mp4")
                archive.addfile(member, io.BytesIO())
            (root / "mouth").mkdir()
            rows = [{"id": sample, "label_tar": "TL1.tar", "label_member": "label.json",
                     "fps": 30, "start_sec": 0, "end_sec": end}
                    for sample, end in (("valid", 0.1), ("missing_tail", 1))]
            with tarfile.open(root / "TS1.tar", "r:") as archive:
                with patch("cv2.VideoCapture") as capture:
                    reader = capture.return_value
                    reader.get.return_value = 30
                    reader.isOpened.return_value = True
                    reader.set.return_value = True
                    reader.read.return_value = (True, np.full((48, 48, 3), 100, dtype=np.uint8))
                    write_mouth_frames(archive, archive.getmember("video.mp4"), rows, root, root)
            self.assertEqual(np.load(root / rows[0]["mouth_frames_path"]).shape, (3, 96, 96))
            self.assertEqual(rows[1]["preparation_exclusion"], "mouth_annotations_do_not_cover_interval")
            self.assertNotIn("mouth_frames_path", rows[1])

    def test_full_selection_can_include_long_and_short_utterances(self):
        rows = [{"id": str(i), "speaker_id": "speaker", "split": "train",
                 "start_sec": 0, "end_sec": duration, "text": "가", "source_tar": "TS1.tar"}
                for i, duration in enumerate((0.5, 4, 20))]
        selected, rejected = choose_samples(rows, lambda text: ["aa"], {"train": 0}, set(), 0, 0)
        self.assertEqual(len(selected), 3)
        self.assertEqual(dict(rejected), {})

    def test_interrupted_preparation_resumes_completed_recordings(self):
        import numpy as np
        import soundfile as sf

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            rows = []
            with tarfile.open(root / "TS1.tar", "w") as archive:
                for index, split in enumerate(("train", "train", "validation")):
                    data = io.BytesIO()
                    samples = np.sin(np.arange(14400, dtype=np.float32) / 8)
                    sf.write(data, samples, 14400, format="WAV", subtype="FLOAT")
                    member = tarfile.TarInfo(f"recording{index}.wav")
                    member.size = len(data.getvalue())
                    archive.addfile(member, io.BytesIO(data.getvalue()))
                    rows.append({"id": f"utterance{index}", "speaker_id": f"speaker{index}",
                                 "split": split, "start_sec": 0, "end_sec": 1, "text": "가",
                                 "source_tar": "TS1.tar", "label_tar": "TL1.tar",
                                 "audio_name": member.name})
            (root / "TL1.tar").touch()
            index_path = root / "index.jsonl"
            index_path.write_text("\n".join(json.dumps(row) for row in rows))
            inventory = root / "inventory.json"
            inventory.write_text(json.dumps({"data_root": str(root)}))
            args = argparse.Namespace(output=root / "prepared", inventory=inventory, index=index_path,
                                      train_limit=0, validation_limit=0, video_limit=0, train_archive=[],
                                      min_seconds=0, max_seconds=0, g2p_dir=root, resume=True)
            calls = []

            def interrupted_audio(archive, member, group, directory):
                calls.append(member.name)
                if len(calls) == 2:
                    raise RuntimeError("interrupted recording")
                write_audio(archive, member, group, directory)

            with patch("scripts.prepare_phone_data.load_g2p", return_value=lambda text: ["aa"]):
                with patch("scripts.prepare_phone_data.write_audio", side_effect=interrupted_audio):
                    with self.assertRaisesRegex(RuntimeError, "interrupted recording"):
                        prepare(args)
                previous = (root / ".prepared.partial/audio/utterance0.wav").stat().st_mtime_ns
                prepare(args)
            self.assertEqual((args.output / "audio/utterance0.wav").stat().st_mtime_ns, previous)
            completed = [json.loads(line) for line in (args.output / "manifest.jsonl").read_text().splitlines()]
            self.assertEqual(len(completed), 3)
            self.assertTrue(all(row["audio_samples"] == 14400 for row in completed))

    def test_pinned_upstream_is_byte_identical(self):
        self.assertEqual(verify()["errors"], [])

    def test_original_bom_vocabulary_preserves_special_tokens_and_space(self):
        root = Path(__file__).resolve().parents[1]
        vocab = load_original_vocab(root / "third_party/olkavs/vocabulary/kor_grapheme.csv")
        self.assertEqual(vocab["<pad>"], 0)
        self.assertEqual(vocab["<unk>"], 3)
        self.assertEqual(vocab[" "], 4)
        self.assertEqual(sorted(vocab.values()), list(range(len(vocab))))

    def test_gpu_profile_matches_companion_package_and_exact_release(self):
        validate_versions("2.7.1+cu128", "2.7.1+cu128", "2.7.1")
        with self.assertRaises(RuntimeError):
            validate_versions("2.7.1+cu128", "2.2.2+cu121")
        with self.assertRaises(RuntimeError):
            validate_versions("2.2.2+cu121", "2.2.2+cu121", "2.7.1")

    def test_largest_two_are_validation(self):
        with tempfile.TemporaryDirectory() as folder:
            files = []
            for i, size in enumerate([400, 100, 200, 300], start=1):
                path = Path(folder) / f"VS{i}.tar"
                path.write_bytes(b"0" * size)
                files.append(path)
            self.assertEqual(select_validation(files), {
                "VS1": "validation", "VS4": "validation", "VS3": "test", "VS2": "test",
            })

    def test_missing_validation_archive_does_not_silently_reassign(self):
        with self.assertRaises(ValueError):
            select_validation([])

    def test_additional_training_archives_and_unpaired_labels_are_discovered(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for kind, name in (("원천데이터", "TS1.tar"), ("원천데이터", "TS240.tar"),
                               ("라벨링데이터", "TL240.tar"), ("라벨링데이터", "TL23.tar")):
                path = root / "1.Training" / kind / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.touch()
            self.assertEqual(discover_training_numbers(root), [1, 23, 240])

    def test_multiview_recording_and_speaker_leakage(self):
        with tempfile.TemporaryDirectory() as folder:
            scans = []
            for view in ("A", "I"):
                path = Path(folder) / f"{view}.tar"
                name = f"VL1/소음환경1/lip_J_1_F_02_C032_{view}_010.json"
                with tarfile.open(path, "w") as archive:
                    data = json.dumps({"example": True}).encode()
                    member = tarfile.TarInfo(name)
                    member.size = len(data)
                    archive.addfile(member, io.BytesIO(data))
                scans.append(scan_archive(path))
            groups = {"train": [scans[0]], "test": [scans[1]]}
            self.assertEqual(len(find_leakage(groups, "speakers_from_filenames")), 1)
            self.assertEqual(len(find_leakage(groups, "recordings_from_filenames")), 1)
            self.assertEqual(scans[0]["header_errors"], [])
            self.assertFalse(scans[0]["payload_verified"])

    def test_truncated_payload_is_rejected_by_header_scan(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "incomplete.tar"
            member = tarfile.TarInfo("lip_J_1_F_02_C032_A_010.mp4")
            member.size = 10240
            path.write_bytes(member.tobuf() + b"incomplete payload")
            self.assertTrue(scan_archive(path)["header_errors"])

    def test_unknown_identity_is_reported(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "unknown.tar"
            with tarfile.open(path, "w") as archive:
                member = tarfile.TarInfo("unknown.json")
                archive.addfile(member, io.BytesIO())
            self.assertEqual(scan_archive(path)["unrecognized_names"], ["unknown.json"])

    def test_valid_but_empty_tar_is_not_ready(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "empty.tar"
            with tarfile.open(path, "w"):
                pass
            self.assertTrue(scan_archive(path)["header_errors"])

    def test_changed_head_is_incompatible_even_if_other_keys_match(self):
        class TensorShape:
            def __init__(self, shape):
                self.shape = shape

        expected = {"encoder.weight": TensorShape((2, 2)), "decoder.weight": TensorShape((75, 2))}
        actual = {"encoder.weight": TensorShape((2, 2)), "decoder.weight": TensorShape((40, 2))}
        report = compare_states(expected, actual)
        self.assertFalse(report["compatible"])
        self.assertEqual(report["shape_mismatches"][0]["key"], "decoder.weight")

    def test_missing_or_extra_checkpoint_keys_fail(self):
        self.assertFalse(compare_states({"encoder.weight": None}, {})["compatible"])
        self.assertFalse(compare_states({}, {"module.encoder.weight": None})["compatible"])
        self.assertTrue(compare_states({}, {})["compatible"])


if __name__ == "__main__":
    unittest.main()
