"""Pool frozen AV features for pronunciation assessment, without inventing labels."""

import math

import numpy as np

from scripts.phone_metrics import greedy_decode


SCALAR_NAMES = [
    "observed_duration_sec", "observed_frame_count", "context_duration_sec", "context_frame_count",
    "target_posterior", "predicted_posterior", "competitor_posterior", "target_margin",
    "blank_posterior", "reference_log_score_gap_per_frame",
]
OPERATION_IDS = {"match": 0, "substitution": 1, "deletion": 2, "insertion": 3}


def pool(matrix, start, end):
    if not 0 <= start < end <= len(matrix):
        raise ValueError("pooling requires a nonempty interval inside the feature sequence")
    block = matrix[start:end].astype(np.float64)
    return block.mean(axis=0).astype(np.float32), block.std(axis=0, ddof=0).astype(np.float32)


def context_frames(window, duration, frame_count):
    if not window or not 0 <= window["start_sec"] < window["end_sec"] <= duration:
        raise ValueError("invalid context playback interval")
    start = max(0, min(frame_count - 1, math.floor(window["start_sec"] / duration * frame_count)))
    end = max(start + 1, min(frame_count, math.ceil(window["end_sec"] / duration * frame_count)))
    return start, end


def extract_segment_features(matrix, log_probs, analysis, phones):
    """Return numeric arrays and metadata for every aligned edit event.

    Observed pools use CTC nonblank activations. Context pools include the
    playback window and may contain neighboring phones. Neither is a reviewed
    full-phone acoustic boundary. Missing observations/targets have explicit masks.
    """
    matrix = np.asarray(matrix)
    log_probs = np.asarray(log_probs)
    duration = analysis["sample"]["duration_sec"]
    compared = analysis.get("comparison")
    if (matrix.ndim != 2 or matrix.dtype != np.float32 or not len(matrix)
            or not np.isfinite(matrix).all() or not math.isfinite(duration) or duration <= 0
            or log_probs.shape != (len(matrix), len(phones))
            or np.isnan(log_probs).any() or np.isposinf(log_probs).any()
            or not np.isclose(np.exp(log_probs).sum(axis=1), 1, atol=1e-5).all()):
        raise ValueError("invalid frozen features, emissions, or duration")
    if (not compared or analysis["alignment"]["observed"]["status"] != "aligned"
            or analysis["alignment"]["observed"]["frame_count"] != len(matrix)
            or greedy_decode(log_probs.argmax(axis=1).tolist()) != analysis["prediction"]["token_ids"]):
        raise ValueError("segment extraction requires matching observed alignment and a target reference")
    vocabulary = {phone: index for index, phone in enumerate(phones)}
    if not phones or phones[0] != "<blank>" or len(vocabulary) != len(phones):
        raise ValueError("expected the trained unique phoneme inventory with blank at zero")
    events = compared["alignment"]
    count, dimension = len(events), matrix.shape[1]
    vectors = {name: np.zeros((count, dimension), np.float32) for name in
               ("observed_mean", "observed_std", "context_mean", "context_std")}
    arrays = {**vectors, "scalars": np.zeros((count, len(SCALAR_NAMES)), np.float32),
              "target_ids": np.full(count, -1, np.int64), "predicted_ids": np.full(count, -1, np.int64),
              "competitor_ids": np.full(count, -1, np.int64),
              "operation_ids": np.empty(count, np.int64),
              "observed_frame_bounds": np.full((count, 2), -1, np.int64),
              "context_frame_bounds": np.empty((count, 2), np.int64),
              "observed_mask": np.zeros(count, np.bool_), "target_mask": np.zeros(count, np.bool_),
              "context_mask": np.ones(count, np.bool_), "score_mask": np.zeros(count, np.bool_),
              "competitor_mask": np.zeros(count, np.bool_),
              "reference_alignment_mask": np.zeros(count, np.bool_),
              "assessment_targets": np.full(count, -100, np.int64),
              "assessment_loss_mask": np.zeros(count, np.bool_)}
    probabilities = np.exp(log_probs.astype(np.float64))
    segments = analysis["alignment"]["observed"]["segments"]
    metadata = []
    for index, event in enumerate(events):
        operation = event["operation"]
        arrays["operation_ids"][index] = OPERATION_IDS[operation]
        expected, predicted = event["reference"], event["predicted"]
        target = vocabulary[expected] if expected is not None else -1
        observed = vocabulary[predicted] if predicted is not None else -1
        if target == 0 or observed == 0:
            raise ValueError("CTC blank is not a target, observation, deletion, or insertion label")
        arrays["target_ids"][index], arrays["predicted_ids"][index] = target, observed
        arrays["target_mask"][index] = target >= 0
        context_start, context_end = context_frames(event["playback"], duration, len(matrix))
        arrays["context_frame_bounds"][index] = context_start, context_end
        arrays["context_mean"][index], arrays["context_std"][index] = pool(matrix, context_start, context_end)
        scalar = {"context_duration_sec": (context_end - context_start) * duration / len(matrix),
                  "context_frame_count": context_end - context_start}
        if observed >= 0:
            segment = segments[event["predicted_index"]]
            if segment["token_id"] != observed:
                raise ValueError("event observation and CTC segment differ")
            start, end = segment["start_frame"], segment["end_frame"]
            arrays["observed_frame_bounds"][index] = start, end
            arrays["observed_mask"][index] = True
            arrays["score_mask"][index] = True
            arrays["observed_mean"][index], arrays["observed_std"][index] = pool(matrix, start, end)
            scores = probabilities[start:end].mean(axis=0)
            competitor_scores = scores.copy()
            competitor_scores[0] = competitor_scores[target if target >= 0 else observed] = -np.inf
            competitor = int(competitor_scores.argmax()) if np.isfinite(competitor_scores).any() else -1
            arrays["competitor_ids"][index] = competitor
            arrays["competitor_mask"][index] = competitor >= 0
            scalar.update(observed_duration_sec=(end - start) * duration / len(matrix),
                          observed_frame_count=end - start, predicted_posterior=float(scores[observed]),
                          target_posterior=float(scores[target]) if target >= 0 else 0.0,
                          competitor_posterior=float(scores[competitor]) if competitor >= 0 else 0.0,
                          blank_posterior=float(scores[0]),
                          target_margin=float(scores[target] - scores[competitor])
                          if target >= 0 and competitor >= 0 else 0.0)
        elif operation != "deletion" or event["start_sec"] is not None or event["end_sec"] is not None:
            raise ValueError("missing observations must remain deletion events with null observed times")
        reference_alignment = analysis["alignment"].get("reference")
        if reference_alignment and reference_alignment["status"] == "aligned":
            arrays["reference_alignment_mask"][index] = True
            scalar["reference_log_score_gap_per_frame"] = analysis["alignment"]["reference_log_score_gap_per_frame"]
        arrays["scalars"][index] = [scalar.get(name, 0.0) for name in SCALAR_NAMES]
        metadata.append({"event_index": index, "operation": operation,
                         "target_phone": expected, "predicted_phone": predicted,
                         "reference_index": event["reference_index"], "predicted_index": event["predicted_index"],
                         "start_sec": event["start_sec"], "end_sec": event["end_sec"],
                         "playback": event["playback"], "requires_review": event["requires_review"],
                         "review_reasons": event["review_reasons"],
                         "boundary_status": "estimated_unvalidated", "assessment_label": None,
                         "reviewed": False, "assessment_loss_mask": False})
    if any(not np.isfinite(value).all() for value in arrays.values() if value.dtype.kind == "f"):
        raise ValueError("non-finite assessment inputs")
    return arrays, metadata
