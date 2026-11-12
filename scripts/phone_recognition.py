"""Reusable frozen CTC prediction and alignment on cached AV features."""

import json
import time
from pathlib import Path

import torch
from torch import nn

from scripts.phone_metrics import align_phones
from scripts.phone_alignment import attach_comparison_timing, ctc_align
from scripts.verify_upstream import ROOT

DEFAULT_RUN = ROOT / "reports/local/phone_ctc_20261111T092359542177Z"

NOTICES = [
    "음소 인식 시험입니다. 인식 차이는 실제 발음 오류로 확정되지 않습니다.",
    "시간 구간은 CTC 정렬의 추정 위치이며 수작업으로 검증한 실제 음소 경계가 아닙니다.",
    "생략 후보에는 관측 음소 시간이 없으며 재생 버튼은 앞뒤 음소의 주변 구간을 들려줍니다.",
    "confidence는 음소 후보의 프레임 확률이며 발음 점수가 아닙니다.",
]

def comparison(reference, predicted):
    if not reference:
        raise ValueError("비교할 목표 음소가 없습니다.")
    counts = {"substitutions": 0, "deletions": 0, "insertions": 0}
    alignment = []
    for expected, actual in align_phones(reference, predicted):
        operation = ("insertion" if expected is None else "deletion" if actual is None
                     else "match" if expected == actual else "substitution")
        if operation != "match":
            counts[{"insertion": "insertions", "deletion": "deletions",
                    "substitution": "substitutions"}[operation]] += 1
        alignment.append({"reference": expected, "predicted": actual, "operation": operation})
    return {"per": sum(counts.values()) / len(reference), **counts, "alignment": alignment}

def decode_logits(logits, phones, duration):
    """Greedy CTC output plus contiguous activation spans, not forced alignment."""
    if (logits.ndim != 2 or not len(logits) or logits.shape[1] != len(phones)
            or not torch.isfinite(logits).all()):
        raise ValueError("invalid phoneme logits")
    probabilities = logits.softmax(dim=-1)
    frame_ids = probabilities.argmax(dim=-1).cpu().tolist()
    segments, token_ids = [], []
    start = 0
    while start < len(frame_ids):
        token = frame_ids[start]
        end = start + 1
        while end < len(frame_ids) and frame_ids[end] == token:
            end += 1
        if token != 0:
            token_ids.append(token)
            segments.append({"phone": phones[token], "start_sec": duration * start / len(frame_ids),
                             "end_sec": duration * end / len(frame_ids),
                             "confidence": float(probabilities[start:end, token].mean().item())})
        start = end
    return {"phones": [phones[token] for token in token_ids], "token_ids": token_ids,
            "frame_count": len(frame_ids), "segments": segments}


class PhoneRecognizer:
    """Head-only inference without HTTP, browser, recording or review dependencies."""

    def __init__(self, *, run_dir=DEFAULT_RUN, device="auto", threads=4):
        if threads < 1:
            raise ValueError("threads must be positive")
        torch.set_num_threads(threads)
        chosen = "cuda" if torch.cuda.is_available() else "cpu"
        self.device = torch.device(chosen if device == "auto" else device)
        if self.device.type == "cuda" and not torch.cuda.is_available():
            raise RuntimeError("CUDA is unavailable in this process")
        self.run_dir = Path(run_dir)
        self.summary = self.read_json(self.run_dir / "summary.json")
        self.config = self.read_json(self.run_dir / "config.json")
        self.phones = self.config["phones"]
        self.phone_to_id = {phone: index for index, phone in enumerate(self.phones)}
        self.head = None


    @staticmethod
    def read_json(path):
        return json.loads(path.read_text(encoding="utf-8"))

    def model_info(self):
        return {"run_dir": str(self.run_dir), "epoch": self.summary["best_epoch"],
                "validation_per": self.summary["best_validation_per"],
                "counts": self.summary["counts"], "feature_mode": "av", "device": str(self.device)}

    def load_head(self):
        if self.head is None:
            payload = torch.load(self.run_dir / "best.pt", map_location="cpu", weights_only=True)
            if (payload["config"]["phones"] != self.phones
                    or payload["config"]["features"] != self.config["features"]
                    or payload["epoch"] != self.summary["best_epoch"]):
                raise ValueError("best checkpoint metadata does not match this run")
            head = nn.Sequential(nn.LayerNorm(self.config["features"]["feature_dim"]),
                                 nn.Linear(self.config["features"]["feature_dim"], len(self.phones)))
            head.load_state_dict(payload["state_dict"], strict=True)
            self.head = head.to(self.device).eval()

    def result(self, matrix, sample, reference, started, media=None):
        self.load_head()
        if (matrix.ndim != 2 or matrix.shape[1] != self.config["features"]["feature_dim"]
                or not len(matrix) or not torch.isfinite(matrix).all()):
            raise ValueError("invalid AV feature sequence")
        with torch.inference_mode():
            logits = self.head(matrix.to(self.device))
            prediction = decode_logits(logits, self.phones, sample["duration_sec"])
            log_probs = logits.log_softmax(dim=-1).cpu().numpy()
        alignment_started = time.perf_counter()
        observed = ctc_align(log_probs, prediction["token_ids"], self.phones, sample["duration_sec"])
        target = ctc_align(log_probs, [self.phone_to_id[p] for p in reference["phones"]],
                           self.phones, sample["duration_sec"]) if reference else None
        compared = attach_comparison_timing(comparison(reference["phones"], prediction["phones"]),
                                            observed, target, sample["duration_sec"]) if reference else None
        reasons = list(dict.fromkeys(reason for event in (compared or {}).get("alignment", [])
                                     for reason in event["review_reasons"]))
        reasons.extend(reason for segment in observed["segments"] for reason in segment["review_reasons"]
                       if reason not in reasons)
        if not prediction["token_ids"]:
            reasons.append("no_observed_phones")
        alignment = {"method": "ctc_viterbi", "time_basis": "utterance_relative_seconds",
                     "boundary_status": "estimated_unvalidated", "observed": observed,
                     "reference": target, "requires_review": bool(reasons), "review_reasons": reasons,
                     "pronunciation_assessed": False,
                     "reference_log_score_gap_per_frame": (
                         target["mean_log_score"] - observed["mean_log_score"]
                         if target and target["status"] == "aligned" else None)}
        return {"sample": sample, "prediction": prediction, "reference": reference,
                "comparison": compared, "alignment": alignment, "media": media,
                "model": self.model_info(), "timing": {"inference_sec": time.perf_counter() - started,
                    "alignment_sec": time.perf_counter() - alignment_started},
                "notices": list(NOTICES)}
