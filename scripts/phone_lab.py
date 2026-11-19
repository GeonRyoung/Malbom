"""Local web lab for the trained AV phoneme recognizer (no training or cloud upload)."""

import argparse
import base64
import json
import math
import mimetypes
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from email.parser import BytesParser
from email.policy import default as email_policy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

import numpy as np
import torch

from scripts.check_checkpoint import sha256
from scripts.review_errors import ReviewError
from scripts.prepare_phone_data import LABEL_SOURCE, load_g2p, normalized_text
from scripts.verify_upstream import ROOT
from scripts.phone_recognition import DEFAULT_RUN, NOTICES, PhoneRecognizer, comparison, decode_logits


MAX_UPLOAD_BYTES = 128 * 1024 * 1024
MAX_CLIP_SECONDS = 20
SAMPLE_ID = re.compile(r"[A-Za-z0-9_-]+\Z")


class LabError(ValueError):
    def __init__(self, message, code="invalid_input", status=400):
        super().__init__(message)
        self.code, self.status = code, status


def finite_number(value, name):
    if isinstance(value, bool):
        raise LabError(f"{name}: 유효한 숫자가 필요합니다.")
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise LabError(f"{name}: 유효한 숫자가 필요합니다.") from None
    if not math.isfinite(number):
        raise LabError(f"{name}: 유효한 숫자가 필요합니다.")
    return number


def checked_roi(roi, width, height):
    if not isinstance(roi, dict):
        raise LabError("영상에서 입 영역을 지정해 주세요.", "roi_required")
    values = [finite_number(roi.get(key), key) for key in ("x", "y", "width", "height")]
    if any(value != round(value) for value in values):
        raise LabError("입 영역 좌표는 원본 영상의 정수 픽셀 단위여야 합니다.")
    x, y, w, h = map(int, values)
    if not (x >= 0 and y >= 0 and w >= 8 and h >= 8 and x + w <= width and y + h <= height):
        raise LabError("입 영역이 영상 밖에 있거나 너무 작습니다.", "invalid_roi")
    return x, y, w, h


def parse_multipart(content_type, body):
    header = ("Content-Type: " + content_type + "\r\nMIME-Version: 1.0\r\n\r\n").encode()
    message = BytesParser(policy=email_policy).parsebytes(header + body)
    if message.get_content_type() != "multipart/form-data" or not message.is_multipart():
        raise LabError("multipart/form-data 업로드가 필요합니다.")
    fields = {}
    for part in message.iter_parts():
        name = part.get_param("name", header="content-disposition")
        if not name or name in fields:
            raise LabError("업로드 항목이 없거나 중복되었습니다.")
        value = part.get_payload(decode=True)
        if value is None:
            raise LabError("잘못된 업로드 형식입니다.")
        if part.get_filename() is not None:
            fields[name] = {"filename": Path(part.get_filename()).name, "data": value}
        else:
            try:
                fields[name] = value.decode("utf-8")
            except UnicodeDecodeError:
                raise LabError("텍스트 항목은 UTF-8이어야 합니다.") from None
    return fields


class PhoneLab(PhoneRecognizer):
    def __init__(self, *, run_dir=DEFAULT_RUN, bundle=None, features=None, device="auto", threads=4,
                 review_bundle=None):
        super().__init__(run_dir=run_dir, device=device, threads=threads)
        self.bundle = Path(bundle or ROOT / "data/phone_av_full")
        self.features = Path(features or ROOT / "data/phone_av_features_full")
        self.review_bundle = Path(review_bundle or ROOT / "data/assessment_features_pilot")
        self._reviews = None
        self.meta = self.read_json(self.bundle / "meta.json")
        feature_meta = self.read_json(self.features / "meta.json")
        self.phones = self.meta["phones"]
        self.phone_to_id = {phone: index for index, phone in enumerate(self.phones)}
        if (self.summary["feature_mode"] != "av" or feature_meta["mode"] != "av"
                or self.phones != self.config["phones"] or self.meta["blank_id"] != 0
                or self.phones[0] != "<blank>"):
            raise ValueError("trained AV head and phoneme inventory do not match")
        for key in ("manifest_sha256", "checkpoint_sha256", "config_sha256", "feature_dim"):
            if self.config["features"][key] != feature_meta[key]:
                raise ValueError(f"trained head and feature cache differ: {key}")
        if feature_meta["manifest_sha256"] != sha256(self.bundle / "manifest.jsonl"):
            raise ValueError("feature cache and data manifest differ")
        with (self.bundle / "manifest.jsonl").open(encoding="utf-8") as stream:
            rows = (json.loads(line) for line in stream if line.strip())
            self.samples = [row for row in rows if row["split"] == "validation"]
        self.by_id = {row["id"]: row for row in self.samples}
        if not self.samples or len(self.by_id) != len(self.samples):
            raise ValueError("expected unique validation samples")
        self.head = self.av_model = self.visual_model = self.g2p = None
        self.lock = threading.RLock()
        self.ffmpeg = shutil.which("ffmpeg")


    def status(self):
        return {"ready": (self.run_dir / "best.pt").is_file(), "device": str(self.device),
                "model": self.model_info(),
                "capabilities": {"samples": True, "upload": True,
                                 "segment_playback": True, "mouth_preview": True,
                                 "review": os.name == "posix" and self.review_bundle.is_dir(),
                                 "embedded_audio": bool(self.ffmpeg),
                                 "max_upload_bytes": MAX_UPLOAD_BYTES,
                                 "max_clip_seconds": MAX_CLIP_SECONDS},
                "scope": "음성·입모양 기반 음소열 인식. 발음 평가 모델은 아직 포함되지 않습니다."}

    def list_samples(self, *, limit=30, offset=0, q=""):
        if not 1 <= limit <= 100 or offset < 0 or len(q) > 300:
            raise LabError("표본 검색 범위가 올바르지 않습니다.")
        query = q.casefold().strip()
        rows = self.samples if not query else [row for row in self.samples if
            query in row["text"].casefold() or query in row["id"].casefold()
            or query in row["speaker_id"].casefold()]
        return {"items": [{"id": row["id"], "text": row["text"], "split": row["split"],
                           "duration_sec": row["audio_samples"] / row["audio_sample_rate"],
                           "speaker_id": row["speaker_id"]} for row in rows[offset:offset + limit]],
                "total": len(rows)}

    def sample(self, sample_id):
        if not isinstance(sample_id, str) or not SAMPLE_ID.fullmatch(sample_id):
            raise LabError("유효한 표본 ID가 필요합니다.", "invalid_sample")
        if sample_id not in self.by_id:
            raise LabError("검증 표본을 찾을 수 없습니다.", "sample_not_found", 404)
        return self.by_id[sample_id]

    @property
    def reviews(self):
        if os.name != "posix":
            raise ReviewError("이 환경에서는 전문가 CSV 검수 저장을 지원하지 않습니다.", "review_unavailable", 503)
        from scripts.assessment_review import AssessmentReview

        with self.lock:
            if self._reviews is None:
                try:
                    review = AssessmentReview(self.review_bundle)
                    if not review.corpus.samefile(self.bundle):
                        raise ReviewError("검수 녹음과 현재 서버의 데이터 묶음이 다릅니다.")
                    self._reviews = review
                except OSError as error:
                    raise ReviewError("검수할 특징 묶음이나 CSV가 없습니다.","review_unavailable",404) from error
            return self._reviews

    def media_path(self, sample_id, *, review=False):
        row = self.reviews.sample(sample_id) if review else self.sample(sample_id)
        path = (self.bundle / row["audio_path"]).resolve()
        if not path.is_relative_to(self.bundle.resolve()) or path.suffix != ".wav":
            raise LabError("잘못된 미디어 경로입니다.")
        return path

    def mouth_preview(self, sample_id, *, start=0, count=90, review=False):
        if not 0 <= start or not 1 <= count <= 180:
            raise LabError("입 영상 프레임 범위를 확인해 주세요.")
        row = self.reviews.sample(sample_id) if review else self.sample(sample_id)
        path = (self.bundle / row["mouth_frames_path"]).resolve()
        if not path.is_relative_to(self.bundle.resolve()):
            raise LabError("잘못된 입 영상 경로입니다.")
        frames = np.load(path, mmap_mode="r", allow_pickle=False)
        if frames.shape != (row["mouth_frames"], 96, 96) or frames.dtype != np.uint8:
            raise ValueError("mouth preview does not match the prepared sample")
        if start >= len(frames):
            raise LabError("입 영상 프레임 범위를 초과했습니다.")
        fps = row["mouth_fps"]
        audio_start = round(row["start_sec"] * row["audio_sample_rate"]) / row["audio_sample_rate"]
        video_start = round(row["start_sec"] * fps) / fps
        chunk = np.asarray(frames[start:start + count])
        return {"width": 96, "height": 96, "fps": fps, "start_frame": start,
                "frame_count": len(chunk), "total_frame_count": len(frames),
                "audio_to_video_offset_sec": audio_start - video_start,
                "encoding": "base64_uint8_grayscale",
                "frames_base64": base64.b64encode(chunk.tobytes()).decode("ascii")}


    def predict(self, sample_id):
        row = self.sample(sample_id)
        with self.lock:
            started = time.perf_counter()
            matrix = np.load(self.features / f"{row['id']}.npy", allow_pickle=False)
            if matrix.dtype != np.float32:
                raise ValueError("cached features must be float32")
            return self.result(torch.from_numpy(matrix), {
                "id": row["id"], "text": row["text"], "split": row["split"],
                "duration_sec": row["audio_samples"] / row["audio_sample_rate"],
                "speaker_id": row["speaker_id"],
            }, {"text": row["text"], "phones": row["phones"], "label_source": row["phone_label_source"]}, started,
                media={"kind": "prepared", "audio_url": f"/api/media/{row['id']}",
                       "mouth_url": f"/api/mouth/{row['id']}", "playback_offset_sec": 0.0,
                       "source_start_sec": round(row["start_sec"] * row["audio_sample_rate"]) / row["audio_sample_rate"]})

    def load_encoders(self):
        if self.av_model is not None:
            return
        from scripts.check_checkpoint import load_original_checkpoint
        from scripts.visual_frontend import PREPROCESSING, VisualFrontend

        model, config, _, audit = load_original_checkpoint(
            ROOT / "checkpoints/audio_visual.pt", ROOT / "third_party/olkavs/configs/inference.yaml")
        expected = self.config["features"]
        if (not audit["checkpoint_loaded"] or audit["checkpoint_sha256"] != expected["checkpoint_sha256"]
                or audit["config_sha256"] != expected["config_sha256"]):
            raise ValueError("original AV checkpoint differs from the trained head")
        visual_path = ROOT / "checkpoints/oxford_visual_frontend.pt"
        if sha256(visual_path) != expected["visual_features"]["checkpoint_sha256"]:
            raise ValueError("Oxford frontend differs from the training feature cache")
        payload = torch.load(visual_path, map_location="cpu", weights_only=True)
        if not payload["meta"]["parity_passed"] or payload["meta"]["preprocessing"] != PREPROCESSING:
            raise ValueError("Oxford frontend has not passed conversion verification")
        visual = VisualFrontend()
        visual.load_state_dict(payload["state_dict"], strict=True)
        model.encoder.to(self.device).eval()
        model.medium.to(self.device).eval()
        self.av_model, self.encoder_config = model, config
        self.visual_model = visual.to(self.device).eval()

    def reference(self, text):
        text = text.strip()
        if not text:
            return None
        normalized = normalized_text(text) if len(text) <= 300 else None
        if not normalized:
            raise LabError("목표 문장은 한글과 문장부호로 300자 이내로 입력해 주세요.", "unsupported_text")
        if self.g2p is None:
            self.g2p = load_g2p(ROOT / "data/tools/KoG2P")
        phones = self.g2p(normalized)
        if not phones or any(phone not in self.phones[1:] for phone in phones):
            raise LabError("목표 문장을 지원되는 음소로 변환하지 못했습니다.")
        return {"text": text, "phones": phones, "label_source": LABEL_SOURCE}

    def predict_upload(self, fields):
        if not isinstance(fields.get("video"), dict) or not fields["video"]["data"]:
            raise LabError("입모양 영상 파일을 선택해 주세요.", "video_required")
        try:
            roi = json.loads(fields.get("roi", "null"))
        except (json.JSONDecodeError, TypeError):
            raise LabError("입 영역 좌표를 확인해 주세요.", "invalid_roi") from None
        start = finite_number(fields.get("start_sec") or 0, "start_sec")
        end_value = fields.get("end_sec")
        end = finite_number(end_value, "end_sec") if end_value else None
        if start < 0 or (end is not None and end <= start):
            raise LabError("분석 구간의 시작·종료 시간을 확인해 주세요.")
        with self.lock, tempfile.TemporaryDirectory(prefix="malbom-phone-lab-") as directory:
            started = time.perf_counter()
            reference = self.reference(fields.get("reference_text", ""))
            video_path = Path(directory) / "video.upload"
            video_path.write_bytes(fields["video"]["data"])
            frames, duration, effective_start = self.read_mouth(video_path, roi, start, end)
            audio = fields.get("audio")
            if audio and not isinstance(audio, dict):
                raise LabError("음성 파일 항목을 확인해 주세요.")
            audio_source = video_path
            if audio:
                audio_source = Path(directory) / "audio.upload"
                audio_source.write_bytes(audio["data"])
            samples = self.read_audio(audio_source, effective_start, duration, Path(directory), embedded=not bool(audio))
            self.load_encoders()
            with torch.inference_mode():
                video = self.visual_model(torch.from_numpy(frames).to(self.device), 32)[None]
                waveform = torch.from_numpy(samples)[None, None].to(self.device)
                matrix = self.av_model.medium(self.av_model.encoder(
                    video, torch.tensor([video.shape[1]], device=self.device),
                    waveform, torch.tensor([len(samples)], device=self.device)))[0]
                result = self.result(matrix, {"id": "upload", "text": reference["text"] if reference else "",
                                              "duration_sec": duration}, reference, started,
                                     media={"kind": "upload", "playback_offset_sec": effective_start,
                                            "source_start_sec": effective_start})
            result["notices"].append("지정한 입 영역을 전체 구간에 고정 적용했습니다. 머리가 움직이면 영역을 다시 확인해 주세요.")
            result["notices"].append("업로드 파일은 추론 후 삭제되며 학습이나 W&B 전송에 사용하지 않습니다.")
            return result

    @staticmethod
    def read_timed_mouth(reader, roi, start, end, cv2):
        """Decode browser VFR clips using presentation times, not a guessed FPS."""
        if end is None or not 0.1 <= end - start <= MAX_CLIP_SECONDS:
            raise LabError("녹화 영상의 분석 종료 시간을 지정해 주세요.", "invalid_duration")
        frames, timestamps, intervals = [], [], []
        previous, before_start, reached_end = None, None, False
        # Decode only a bounded range, including frames skipped before start.
        limit = min(100000, math.ceil((end + 1) * 120))
        for _ in range(limit):
            ok, frame = reader.read()
            if not ok:
                break
            timestamp = reader.get(cv2.CAP_PROP_POS_MSEC) / 1000
            if not math.isfinite(timestamp) or timestamp < 0 or (previous is not None and timestamp < previous):
                raise LabError("영상의 시간 정보를 읽지 못했습니다. 다시 녹화해 주세요.", "video_timestamps_invalid")
            if previous is not None:
                if timestamp == previous:
                    # Duplicate presentation times add no timing information.
                    continue
                intervals.append(timestamp - previous)
            previous = timestamp
            if timestamp >= end:
                reached_end = True
                break
            height, width = frame.shape[:2]
            x, y, w, h = checked_roi(roi, width, height)
            gray = cv2.cvtColor(frame[y:y + h, x:x + w], cv2.COLOR_BGR2GRAY)
            crop = cv2.resize(gray, (96, 96), interpolation=cv2.INTER_AREA)
            if timestamp < start:
                before_start = (crop, timestamp)
                continue
            if not frames and before_start is not None:
                frames.append(before_start[0])
                timestamps.append(before_start[1])
            frames.append(crop)
            timestamps.append(timestamp)
        else:
            raise LabError("영상의 시간 범위를 읽지 못했습니다. 짧은 구간으로 다시 녹화해 주세요.", "video_timestamps_invalid")
        if len(intervals) < 1 or len(frames) < 2:
            raise LabError("영상의 시간 정보를 확인하지 못했습니다. 다시 녹화해 주세요.", "video_timestamps_invalid")
        actual_end = end if reached_end else min(end, timestamps[-1] + float(np.median(intervals[-120:])))
        if not reached_end and end - actual_end > 0.15:
            raise LabError("분석 구간의 영상 프레임이 불완전합니다.", "video_incomplete")
        duration = actual_end - start
        if duration < 0.1:
            raise LabError("녹화 구간이 너무 짧습니다.", "invalid_duration")
        target_count = max(1, round(duration * 30))
        sample_times = start + np.arange(target_count) / 30
        indices = np.clip(np.searchsorted(timestamps, sample_times, side="right") - 1, 0, len(frames) - 1)
        return np.stack(frames)[indices], duration, start

    @staticmethod
    def read_mouth(video_path, roi, start, end):
        import cv2

        reader = cv2.VideoCapture(str(video_path))
        try:
            if not reader.isOpened():
                raise LabError("영상을 읽지 못했습니다. MP4 또는 WebM 형식을 확인해 주세요.", "video_decode_failed")
            fps = reader.get(cv2.CAP_PROP_FPS)
            raw_count = reader.get(cv2.CAP_PROP_FRAME_COUNT)
            count = int(raw_count) if math.isfinite(raw_count) and 0 < raw_count < 2**31 else None
            if not math.isfinite(fps) or not 1 <= fps <= 120:
                print(json.dumps({"video_timing": "presentation_timestamp_fallback", "reported_fps": str(fps),
                                  "reported_frame_count": str(raw_count)}, ensure_ascii=False), flush=True)
                return PhoneLab.read_timed_mouth(reader, roi, start, end, cv2)
            # OLKAVS was trained around 30 fps. Resample decoded frames to that cadence.
            # MediaRecorder WebM may omit duration/frame-count metadata. The UI
            # supplies a bounded end time; decode such clips sequentially.
            total = count / fps if count else None
            if end is None and total is None:
                raise LabError("분석 구간의 종료 시간을 지정해 주세요.", "invalid_duration")
            end = total if end is None else end
            if (total is not None and end > total + 1 / fps) or not 0.1 <= end - start <= MAX_CLIP_SECONDS:
                raise LabError(f"분석 구간은 영상 안의 0.1~{MAX_CLIP_SECONDS}초여야 합니다.", "invalid_duration")
            width, height = int(reader.get(cv2.CAP_PROP_FRAME_WIDTH)), int(reader.get(cv2.CAP_PROP_FRAME_HEIGHT))
            x, y, w, h = checked_roi(roi, width, height)
            first, stop = round(start * fps), round(end * fps)
            if count:
                stop = min(count, stop)
            if first >= stop:
                raise LabError("분석 구간으로 이동하지 못했습니다.")
            if first and count and reader.set(cv2.CAP_PROP_POS_FRAMES, first):
                position = first
            else:
                position = 0
            decoded = []
            for index in range(position, stop):
                ok, frame = reader.read()
                if not ok:
                    # Camera audio and video clocks can finish a few frames apart.
                    if count is None and decoded and stop - index <= math.ceil(fps * 0.15):
                        break
                    raise LabError("분석 구간의 영상 프레임이 불완전합니다.")
                if index < first:
                    continue
                gray = cv2.cvtColor(frame[y:y + h, x:x + w], cv2.COLOR_BGR2GRAY)
                decoded.append(cv2.resize(gray, (96, 96), interpolation=cv2.INTER_AREA))
            duration = len(decoded) / fps
            if duration < 0.1:
                raise LabError("녹화 구간이 너무 짧습니다.", "invalid_duration")
            target_count = max(1, round(duration * 30))
            indices = np.minimum((np.arange(target_count) * fps / 30).astype(int), len(decoded) - 1)
            return np.stack(decoded)[indices], duration, first / fps
        finally:
            reader.release()

    def read_audio(self, source, start, duration, directory, *, embedded):
        import soundfile as sf
        import soxr

        if embedded:
            if not self.ffmpeg:
                raise LabError("영상 내 음성을 읽으려면 FFmpeg가 필요합니다. 같은 시각에 시작하는 WAV 음성을 별도로 첨부해 주세요.",
                               "embedded_audio_unavailable")
            output = directory / "decoded.wav"
            command = [self.ffmpeg, "-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file,pipe", "-i", str(source),
                       "-ss", str(start), "-t", str(duration), "-vn", "-acodec", "pcm_f32le", str(output)]
            try:
                subprocess.run(command, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60)
            except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
                raise LabError("영상의 음성을 읽지 못했습니다. WAV 음성을 별도로 첨부해 주세요.", "audio_decode_failed") from None
            source, start = output, 0
        try:
            with sf.SoundFile(source) as reader:
                first, stop = round(start * reader.samplerate), round((start + duration) * reader.samplerate)
                if stop > len(reader) + round(0.08 * reader.samplerate):
                    raise LabError("음성이 분석 구간보다 짧습니다. 영상과 같은 시작 시각의 음성을 첨부해 주세요.", "audio_video_mismatch")
                reader.seek(first)
                samples = reader.read(min(stop, len(reader)) - first, dtype="float32", always_2d=True).mean(axis=1)
                sample_rate = reader.samplerate
        except (RuntimeError, OSError):
            raise LabError("음성을 읽지 못했습니다. WAV 파일을 사용해 주세요.", "audio_decode_failed") from None
        if not len(samples) or not np.isfinite(samples).all() or samples.std() <= 1e-6:
            raise LabError("음성이 비어 있거나 무음입니다.", "silent_audio")
        if sample_rate != 14400:
            samples = soxr.resample(samples, sample_rate, 14400, quality="HQ")
        return ((samples - samples.mean()) / samples.std()).astype(np.float32)


class LabHandler(BaseHTTPRequestHandler):
    server_version = "MalBomPhoneLab/1.0"
    protocol_version = "HTTP/1.1"

    @property
    def lab(self):
        return self.server.lab

    def json_response(self, value, status=200):
        data = json.dumps(value, ensure_ascii=False, allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def local_request(self):
        host = self.headers.get("Host", "")
        valid = {f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}"}
        if host not in valid:
            raise LabError("로컬 주소로 접속해 주세요.", "invalid_host", 403)
        origin = self.headers.get("Origin")
        if origin and origin not in {f"http://{item}" for item in valid}:
            raise LabError("동일한 로컬 페이지에서 요청해 주세요.", "invalid_origin", 403)

    def handle_error(self, error):
        if isinstance(error, (LabError,ReviewError)):
            self.json_response({"error": {"message": str(error), "code": error.code}}, error.status)
        else:
            self.log_error("%s: %s", type(error).__name__, error)
            self.json_response({"error": {"message": "추론을 완료하지 못했습니다. 실행 터미널의 오류를 확인해 주세요.",
                                          "code": "inference_failed"}}, 500)

    def do_GET(self):
        try:
            self.local_request()
            url = urlsplit(self.path)
            if url.path == "/api/status":
                return self.json_response(self.lab.status())
            if url.path == "/api/review/status":
                return self.json_response(self.lab.reviews.status())
            if url.path == "/api/review/items":
                query = parse_qs(url.query)
                return self.json_response(self.lab.reviews.list_items(
                    status=query.get("status",["all"])[0],split=query.get("split",["all"])[0],
                    operation=query.get("operation",["all"])[0],q=query.get("q",[""])[0]))
            if url.path == "/api/review/item":
                return self.json_response(self.lab.reviews.item(parse_qs(url.query).get("id",[""])[0]))
            if url.path == "/api/review/export.csv":
                data = self.lab.reviews.export_csv()
                self.send_response(200)
                self.send_header("Content-Type","text/csv; charset=utf-8")
                self.send_header("Content-Disposition",'attachment; filename="malbom_review_queue.csv"')
                self.send_header("Cache-Control","no-store")
                self.send_header("Content-Length",str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            if url.path.startswith("/api/review/audio/"):
                return self.file_response(self.lab.media_path(
                    unquote(url.path[len("/api/review/audio/"):]),review=True),"audio/wav")
            if url.path == "/api/samples":
                query = parse_qs(url.query)
                try:
                    limit, offset = int(query.get("limit", [30])[0]), int(query.get("offset", [0])[0])
                except ValueError:
                    raise LabError("표본 검색 범위가 올바르지 않습니다.") from None
                return self.json_response(self.lab.list_samples(limit=limit, offset=offset,
                                          q=query.get("q", [""])[0]))
            if url.path.startswith("/api/media/"):
                return self.file_response(self.lab.media_path(unquote(url.path[len("/api/media/"):])), "audio/wav")
            if url.path.startswith("/api/mouth/") or url.path.startswith("/api/review/mouth/"):
                query = parse_qs(url.query)
                try:
                    start, count = int(query.get("start", [0])[0]), int(query.get("count", [90])[0])
                except ValueError:
                    raise LabError("입 영상 프레임 범위를 확인해 주세요.") from None
                review = url.path.startswith("/api/review/mouth/")
                prefix = "/api/review/mouth/" if review else "/api/mouth/"
                return self.json_response(self.lab.mouth_preview(
                    unquote(url.path[len(prefix):]), start=start, count=count,review=review))
            name = "index.html" if url.path == "/" else "review.html" if url.path in {"/review","/review/"} else url.path.lstrip("/")
            if name not in {"index.html", "app.js", "style.css", "playback.js", "phonemes.js", "recording.js", "capture-audio.js",
                            "review.html", "review.js", "review.css"}:
                raise LabError("페이지를 찾을 수 없습니다.", "not_found", 404)
            self.file_response(ROOT / "web/phone-lab" / name)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as error:
            self.handle_error(error)

    def file_response(self, path, content_type=None):
        if not path.is_file():
            raise LabError("파일을 찾을 수 없습니다.", "not_found", 404)
        size = path.stat().st_size
        lower, upper, status = 0, size - 1, 200
        audio = content_type == "audio/wav"
        requested = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range", "")) if audio else None
        if requested and any(requested.groups()):
            first, last = requested.groups()
            if first:
                lower = int(first)
                upper = min(int(last), size - 1) if last else size - 1
            else:
                lower = max(0, size - int(last))
            if lower > upper or lower >= size:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            status = 206
        self.send_response(status)
        self.send_header("Content-Type", content_type or mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(max(0, upper - lower + 1)))
        if audio:
            self.send_header("Accept-Ranges", "bytes")
        if status == 206:
            self.send_header("Content-Range", f"bytes {lower}-{upper}/{size}")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        with path.open("rb") as stream:
            stream.seek(lower)
            remaining = upper - lower + 1
            while remaining > 0:
                chunk = stream.read(min(1024 * 1024, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def do_POST(self):
        try:
            self.local_request()
            path = urlsplit(self.path).path
            if path not in {"/api/predict", "/api/predict-upload","/api/review/save","/api/review/link"}:
                raise LabError("요청 경로를 찾을 수 없습니다.", "not_found", 404)
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                raise LabError("요청 크기가 올바르지 않습니다.") from None
            limit = MAX_UPLOAD_BYTES if path.endswith("upload") else 65536 if path.startswith("/api/review/") else 4096
            if not 0 < length <= limit:
                self.close_connection = True
                raise LabError("파일은 128 MiB 이하로 선택해 주세요.", "payload_too_large", 413)
            self.connection.settimeout(120)
            body = self.rfile.read(length)
            if len(body) != length:
                raise LabError("업로드가 완료되지 않았습니다.")
            if path != "/api/predict-upload":
                try:
                    payload = json.loads(body)
                except (json.JSONDecodeError, UnicodeDecodeError):
                    raise LabError("올바른 JSON 요청이 필요합니다.") from None
                if not isinstance(payload, dict):
                    raise LabError("올바른 JSON 요청이 필요합니다.")
                if path == "/api/predict":
                    result = self.lab.predict(payload.get("sample_id"))
                elif path == "/api/review/save":
                    result = self.lab.reviews.save(payload)
                else:
                    result = self.lab.reviews.link(payload)
            else:
                result = self.lab.predict_upload(parse_multipart(self.headers.get("Content-Type", ""), body))
            self.json_response(result)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as error:
            self.handle_error(error)


class CaptureOnlyLab:
    """Explicit recording UI mode; never returns a synthetic inference result."""

    def status(self):
        return {"ready": False, "model": {},
                "scope": "촬영 전용 모드입니다. 카메라·녹화·입 영역 지정은 사용할 수 있지만, 실제 음소 분석에는 다른 PC의 학습 가중치와 설정 파일이 필요합니다.",
                "capabilities": {"samples": False, "upload": False, "review": False,
                                 "embedded_audio": False, "max_clip_seconds": MAX_CLIP_SECONDS,
                                 "max_upload_bytes": MAX_UPLOAD_BYTES}}

    def list_samples(self, **kwargs):
        return {"items": [], "total": 0}

    def __getattr__(self, name):
        raise LabError("촬영 전용 모드에서는 추론·샘플·검수 API를 사용할 수 없습니다. 학습 파일을 준비해 주세요.",
                       "model_unavailable", 503)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-dir", type=Path, default=DEFAULT_RUN)
    parser.add_argument("--bundle", type=Path, default=ROOT / "data/phone_av_full")
    parser.add_argument("--features", type=Path, default=ROOT / "data/phone_av_features_full")
    parser.add_argument("--review-bundle",type=Path,default=ROOT / "data/assessment_features_pilot")
    parser.add_argument("--device", choices=("auto", "cpu", "cuda"), default="auto")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--capture-only", action="store_true", help="Serve recording UI without loading model assets; inference stays disabled")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("port must be between 1 and 65535")
    lab = CaptureOnlyLab() if args.capture_only else PhoneLab(run_dir=args.run_dir, bundle=args.bundle, features=args.features,
                   device=args.device, threads=args.threads,review_bundle=args.review_bundle)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), LabHandler)
    server.lab = lab
    print(f"MalBom 음소 테스트: http://localhost:{args.port}", flush=True)
    print(f"MalBom 라벨 검수: http://localhost:{args.port}/review",flush=True)
    if args.capture_only:
        print("Capture only: camera UI available; actual inference disabled until model assets are supplied.", flush=True)
    else:
        print(f"Device: {lab.device}; best epoch: {lab.summary['best_epoch']}; validation: {len(lab.samples)} samples", flush=True)
    if not args.capture_only and not lab.ffmpeg:
        print("FFmpeg 미설치: 새 영상 분석 시 같은 시각에 시작하는 WAV 음성을 함께 첨부하세요.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
