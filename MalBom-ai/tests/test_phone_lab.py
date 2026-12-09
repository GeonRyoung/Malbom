import json
import math
import base64
import io
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np

import torch

from scripts.phone_lab import (
    DEFAULT_RUN, LabError, LabHandler, PhoneLab, checked_roi, comparison, decode_logits, parse_multipart,
)


class PhoneLabTests(unittest.TestCase):
    def test_invalid_camera_fps_uses_real_frame_timestamps(self):
        import cv2
        class TimestampCapture:
            def __init__(self, fps, times):
                self.fps, self.times, self.index, self.released = fps, times, 0, False
            def isOpened(self): return True
            def get(self, prop):
                return {cv2.CAP_PROP_FPS: self.fps, cv2.CAP_PROP_FRAME_COUNT: -1,
                        cv2.CAP_PROP_POS_MSEC: self.times[max(0, self.index-1)] * 1000}[prop]
            def read(self):
                if self.index >= len(self.times): return False, None
                frame = np.full((16, 16, 3), self.index, np.uint8)
                self.index += 1
                return True, frame
            def release(self): self.released = True
        roi = {'x': 0, 'y': 0, 'width': 16, 'height': 16}
        for fps in (0, 1000, math.nan):
            with self.subTest(fps=fps):
                capture = TimestampCapture(fps, [0, 0.04, 0.09, 0.13, 0.2, 0.23, 0.3])
                with patch('cv2.VideoCapture', return_value=capture):
                    frames, duration, start = PhoneLab.read_mouth(Path('camera.webm'), roi, 0, 0.28)
                self.assertEqual((duration, start), (0.28, 0))
                np.testing.assert_array_equal(frames[:, 0, 0], [0, 0, 1, 2, 3, 3, 4, 5])
                self.assertTrue(capture.released)
        for times in ([0, 0, 0], [0, 0.1, 0.05]):
            capture = TimestampCapture(1000, times)
            with patch('cv2.VideoCapture', return_value=capture):
                with self.assertRaises(LabError) as error:
                    PhoneLab.read_mouth(Path('camera.webm'), roi, 0, 0.28)
            self.assertEqual(error.exception.code, 'video_timestamps_invalid')
            self.assertTrue(capture.released)

    def test_camera_webm_without_duration_metadata_decodes_bounded_frames(self):
        import cv2
        class Capture:
            def __init__(self, frames):
                self.frames = frames
                self.released = False
            def isOpened(self): return True
            def get(self, prop):
                return {cv2.CAP_PROP_FPS: 30, cv2.CAP_PROP_FRAME_COUNT: -1,
                        cv2.CAP_PROP_FRAME_WIDTH: 16, cv2.CAP_PROP_FRAME_HEIGHT: 16}[prop]
            def read(self):
                if not self.frames: return False, None
                return True, self.frames.pop(0)
            def release(self): self.released = True
        capture = Capture([np.zeros((16, 16, 3), np.uint8) for _ in range(29)])
        with patch('cv2.VideoCapture', return_value=capture):
            frames, duration, start = PhoneLab.read_mouth(Path('camera.webm'),
                {'x': 0, 'y': 0, 'width': 16, 'height': 16}, 0.2, 1.0)
        self.assertEqual(frames.shape, (23, 96, 96))
        self.assertAlmostEqual(duration, 23/30)
        self.assertEqual(start, 0.2)
        self.assertTrue(capture.released)
        with patch('cv2.VideoCapture', return_value=Capture([])):
            with self.assertRaises(LabError):
                PhoneLab.read_mouth(Path('camera.webm'), {'x': 0, 'y': 0, 'width': 16, 'height': 16}, 0, None)
        with patch('cv2.VideoCapture', return_value=Capture([np.zeros((16, 16, 3), np.uint8)])):
            with self.assertRaisesRegex(LabError, '불완전'):
                PhoneLab.read_mouth(Path('camera.webm'), {'x': 0, 'y': 0, 'width': 16, 'height': 16}, 0, 1)

    def test_blank_separated_repeats_have_separate_activation_spans(self):
        logits = torch.full((6, 3), -10.0)
        for index, token in enumerate([1, 1, 0, 1, 2, 0]):
            logits[index, token] = 10
        result = decode_logits(logits, ["<blank>", "aa", "mm"], 3)
        self.assertEqual(result["phones"], ["aa", "aa", "mm"])
        self.assertEqual(result["segments"][0]["start_sec"], 0)
        self.assertEqual(result["segments"][0]["end_sec"], 1)
        self.assertEqual(result["segments"][1]["start_sec"], 1.5)
        self.assertGreater(result["segments"][0]["confidence"], 0.99)

    def test_empty_recognition_is_a_deletion_and_not_a_perfect_score(self):
        result = comparison(["aa", "mm"], [])
        self.assertEqual(result["per"], 1)
        self.assertEqual(result["deletions"], 2)
        self.assertEqual([row["operation"] for row in result["alignment"]], ["deletion"] * 2)

    def test_roi_must_be_inside_source_pixels_and_finite(self):
        self.assertEqual(checked_roi({"x": 2, "y": 3, "width": 20, "height": 15}, 40, 30),
                         (2, 3, 20, 15))
        for roi in (None, {"x": -1, "y": 0, "width": 20, "height": 20},
                    {"x": 25, "y": 0, "width": 20, "height": 20},
                    {"x": math.nan, "y": 0, "width": 20, "height": 20},
                    {"x": 0.5, "y": 0, "width": 20, "height": 20}):
            with self.assertRaises(LabError):
                checked_roi(roi, 40, 30)

    def test_multipart_preserves_binary_video_and_utf8_reference(self):
        body = (b"--boundary\r\nContent-Disposition: form-data; name=\"video\"; filename=\"x.mp4\"\r\n"
                b"Content-Type: video/mp4\r\n\r\n\x00\xff\x01\r\n"
                b"--boundary\r\nContent-Disposition: form-data; name=\"reference_text\"\r\n\r\n"
                + "엄마가.".encode() + b"\r\n--boundary--\r\n")
        fields = parse_multipart("multipart/form-data; boundary=boundary", body)
        self.assertEqual(fields["video"]["data"], b"\x00\xff\x01")
        self.assertEqual(fields["reference_text"], "엄마가.")
        with self.assertRaises(LabError):
            parse_multipart("text/plain", body)

    @unittest.skipUnless((DEFAULT_RUN / "best.pt").is_file(), "local trained model is unavailable")
    def test_actual_trained_head_recognizes_held_out_sample_without_loading_encoders(self):
        lab = PhoneLab(device="cpu")
        result = lab.predict("lip_J_1_F_02_C428_A_006_0040")
        self.assertEqual(result["model"]["epoch"], 8)
        self.assertEqual(result["sample"]["split"], "validation")
        self.assertEqual(result["model"]["feature_mode"], "av")
        self.assertEqual(result["prediction"]["phones"], ["vv", "mf", "mm", "aa", "k0", "aa"])
        self.assertEqual(result["comparison"]["per"], 0)
        self.assertGreater(result["prediction"]["frame_count"], 0)
        self.assertEqual(len(result["prediction"]["phones"]), len(result["prediction"]["segments"]))
        self.assertTrue(all(p.grad is None for p in lab.head.parameters()))
        self.assertIsNone(lab.av_model)
        self.assertIsNone(lab.visual_model)
        self.assertEqual(result["reference"]["label_source"], "weak_kog2p")
        self.assertEqual(result["alignment"]["observed"]["status"], "aligned")
        self.assertEqual(result["alignment"]["reference"]["status"], "aligned")
        self.assertEqual(result["alignment"]["boundary_status"], "estimated_unvalidated")
        self.assertFalse(result["comparison"]["pronunciation_assessed"])
        self.assertEqual(result["media"]["playback_offset_sec"], 0)
        for item in result["comparison"]["alignment"]:
            self.assertLess(item["playback"]["start_sec"], item["playback"]["end_sec"])
            self.assertGreaterEqual(item["playback"]["start_sec"], 0)
            self.assertLessEqual(item["playback"]["end_sec"], result["sample"]["duration_sec"])
        preview = lab.mouth_preview(result["sample"]["id"], start=1, count=3)
        self.assertEqual(preview["frame_count"], 3)
        self.assertEqual(len(base64.b64decode(preview["frames_base64"])), 3 * 96 * 96)
        self.assertLessEqual(abs(preview["audio_to_video_offset_sec"]), 1 / preview["fps"])
        with self.assertRaises(LabError):
            lab.mouth_preview(result["sample"]["id"], count=181)
        json.dumps(result, allow_nan=False)
        self.assertGreater(lab.list_samples(q="엄마")["total"], 0)
        with self.assertRaises(LabError):
            lab.predict("../../checkpoints/audio_visual")
        with self.assertRaises(LabError):
            lab.predict_upload({"video": {"filename": "test.mp4", "data": b"x"},
                                "roi": "not JSON"})


class MediaRequestTests(unittest.TestCase):
    def test_audio_byte_ranges_support_seeking_without_serving_extra_bytes(self):
        class Connection:
            def __init__(self, request):
                self.request = request
                self.response = bytearray()

            def makefile(self, *args):
                return io.BytesIO(self.request)

            def sendall(self, data):
                self.response.extend(data)

        class QuietHandler(LabHandler):
            def log_message(self, *args):
                pass

        with tempfile.TemporaryDirectory() as folder:
            audio = Path(folder) / "clip.wav"
            audio.write_bytes(b"abcdefghij")
            server = SimpleNamespace(server_port=8765, lab=SimpleNamespace(media_path=lambda sample: audio))
            for requested, status, expected, content_range in (
                (None, 200, b"abcdefghij", None),
                ("bytes=2-5", 206, b"cdef", "bytes 2-5/10"),
                ("bytes=7-", 206, b"hij", "bytes 7-9/10"),
                ("bytes=-2", 206, b"ij", "bytes 8-9/10"),
                ("bytes=99-", 416, b"", "bytes */10"),
                ("bytes=-0", 416, b"", "bytes */10"),
            ):
                with self.subTest(range=requested):
                    headers = f"Range: {requested}\r\n" if requested else ""
                    request = ("GET /api/media/sample HTTP/1.1\r\nHost: 127.0.0.1:8765\r\n"
                               f"Connection: close\r\n{headers}\r\n").encode()
                    connection = Connection(request)
                    QuietHandler(connection, ("127.0.0.1", 30123), server)
                    header, payload = bytes(connection.response).split(b"\r\n\r\n", 1)
                    self.assertEqual(int(header.split()[1]), status)
                    self.assertEqual(payload, expected)
                    if content_range:
                        self.assertIn(f"Content-Range: {content_range}".encode(), header)


if __name__ == "__main__":
    unittest.main()
