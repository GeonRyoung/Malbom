"""CTC Viterbi alignment and playback windows, not pronunciation assessment.

The state graph follows Graves et al., ICML 2006: alternating blank/label
states with a two-state transition only between different nonblank labels.
CTC emission locations remain estimates, not reviewed acoustic boundaries.
"""

import math

import numpy as np


def ctc_align(log_probs, token_ids, phones, duration_sec, blank_id=0):
    emissions = np.asarray(log_probs, dtype=np.float64)
    if (emissions.ndim != 2 or emissions.shape[1] != len(phones) or not len(emissions)
            or np.isnan(emissions).any() or np.isposinf(emissions).any()
            or not np.isclose(np.exp(emissions).sum(axis=1), 1, atol=1e-5).all()):
        raise ValueError("expected normalized CTC log probabilities [frames, vocabulary]")
    if not math.isfinite(duration_sec) or duration_sec <= 0:
        raise ValueError("duration must be finite and positive")
    if type(blank_id) is not int or not 0 <= blank_id < len(phones):
        raise ValueError("invalid CTC blank ID")
    targets = list(token_ids)
    if any(type(token) is not int or token == blank_id or not 0 <= token < len(phones)
           for token in targets):
        raise ValueError("alignment targets must be valid nonblank token IDs")
    frame_count = len(emissions)
    required = len(targets) + sum(a == b for a, b in zip(targets, targets[1:]))
    base = {"method": "ctc_viterbi", "boundary_status": "estimated_unvalidated",
            "frame_count": frame_count, "duration_sec": duration_sec,
            "frame_duration_sec": duration_sec / frame_count,
            "required_frames": required, "segments": []}
    if required > frame_count:
        return {**base, "status": "unavailable", "reason": "insufficient_frames",
                "log_score": None, "mean_log_score": None}
    states = np.full(2 * len(targets) + 1, blank_id, dtype=np.int64)
    states[1::2] = targets
    skip = np.zeros(len(states), dtype=bool)
    skip[2:] = (states[2:] != blank_id) & (states[2:] != states[:-2])
    previous = np.full(len(states), -np.inf)
    previous[0] = emissions[0, blank_id]
    if targets:
        previous[1] = emissions[0, targets[0]]
    back = np.zeros((frame_count, len(states)), dtype=np.uint8)
    for frame in range(1, frame_count):
        advance = np.full(len(states), -np.inf)
        advance[1:] = previous[:-1]
        jump = np.full(len(states), -np.inf)
        jump[2:] = previous[:-2]
        jump[~skip] = -np.inf
        choices = np.stack((previous, advance, jump))
        best = choices.argmax(axis=0)
        previous = choices[best, np.arange(len(states))] + emissions[frame, states]
        back[frame] = best
    last = len(states) - 1
    if targets and previous[last - 1] >= previous[last]:
        last -= 1
    score = float(previous[last])
    if not math.isfinite(score):
        return {**base, "status": "unavailable", "reason": "no_finite_path",
                "log_score": None, "mean_log_score": None}
    path = np.empty(frame_count, dtype=np.int64)
    for frame in range(frame_count - 1, -1, -1):
        path[frame] = last
        if frame:
            last -= int(back[frame, last])
    winners = emissions.argmax(axis=1)
    segments = []
    for index, token in enumerate(targets):
        frames = np.flatnonzero(path == 2 * index + 1)
        start, end = int(frames[0]), int(frames[-1]) + 1
        probabilities = np.exp(emissions[frames, token])
        competitors = emissions[frames].copy()
        competitors[:, token] = -np.inf
        margin = probabilities - np.exp(competitors.max(axis=1))
        non_top = int((winners[frames] != token).sum())
        ambiguous = bool((margin <= 0).any())
        start_sec = duration_sec * (start / frame_count)
        end_sec = duration_sec if end == frame_count else duration_sec * (end / frame_count)
        segments.append({"phone_index": index, "token_id": token, "phone": phones[token],
                         "start_frame": start, "end_frame": end,
                         "start_sec": start_sec, "end_sec": end_sec,
                         "playback": playback_window(start_sec, end_sec, duration_sec),
                         "confidence": float(probabilities.mean()),
                         "mean_log_posterior": float(emissions[frames, token].mean()),
                         "non_top_frames": non_top, "requires_review": non_top > 0 or ambiguous,
                         "review_reasons": (["forced_target_conflict"] if non_top else [])
                         + (["ambiguous_frame_output"] if ambiguous and not non_top else [])})
    return {**base, "status": "aligned", "reason": None, "segments": segments,
            "log_score": score, "mean_log_score": score / frame_count}


def playback_window(start, end, duration_sec, padding_sec=0.12):
    if (not all(math.isfinite(value) for value in (start, end, duration_sec, padding_sec))
            or duration_sec <= 0 or padding_sec < 0 or not 0 <= start <= end <= duration_sec):
        raise ValueError("invalid playback interval")
    lower, upper = max(0.0, start - padding_sec), min(duration_sec, end + padding_sec)
    return {"start_sec": lower, "end_sec": upper} if upper > lower else None


def attach_comparison_timing(comparison, observed, reference, duration_sec):
    """Attach observed intervals to edit operations; deletion time stays null."""
    events = []
    reference_index = predicted_index = 0
    observed_segments = observed["segments"]
    reference_segments = reference["segments"] if reference and reference["status"] == "aligned" else []
    if sum(item["predicted"] is not None for item in comparison["alignment"]) != len(observed_segments):
        raise ValueError("edit alignment and observed CTC segments differ")
    for item in comparison["alignment"]:
        expected, predicted = item["reference"], item["predicted"]
        expected_index = reference_index if expected is not None else None
        actual_index = predicted_index if predicted is not None else None
        actual = observed_segments[actual_index] if actual_index is not None else None
        target = reference_segments[expected_index] if expected_index is not None and reference_segments else None
        reasons = []
        if item["operation"] != "match":
            reasons.append("recognition_difference")
        if reference and reference["status"] != "aligned":
            reasons.append("reference_alignment_unavailable")
        if target and target["requires_review"]:
            reasons.extend(target["review_reasons"])
        if actual:
            reasons.extend(actual["review_reasons"])
            start, end = actual["start_sec"], actual["end_sec"]
            window = playback_window(start, end, duration_sec)
            source = "observed_ctc"
        else:
            # Locate the gap between adjacent OBSERVED phones. Never turn a
            # forced reference-only label into evidence of a spoken segment.
            previous = observed_segments[predicted_index - 1] if predicted_index else None
            following = observed_segments[predicted_index] if predicted_index < len(observed_segments) else None
            start = end = None
            gap_start = previous["end_sec"] if previous else 0.0
            gap_end = following["start_sec"] if following else duration_sec
            window = playback_window(gap_start, gap_end, duration_sec)
            source = "observed_neighbor_context"
            reasons.append("no_observed_interval")
        events.append({**item, "reference_index": expected_index, "predicted_index": actual_index,
                       "start_sec": start, "end_sec": end,
                       "confidence": actual["confidence"] if actual else None,
                       "timing_source": source, "time_status": "estimated" if actual else "context_only",
                       "playback": window, "requires_review": bool(reasons),
                       "review_reasons": list(dict.fromkeys(reasons))})
        reference_index += expected is not None
        predicted_index += predicted is not None
    if reference_segments and reference_index != len(reference_segments):
        raise ValueError("edit alignment and reference CTC segments differ")
    return {**comparison, "alignment": events, "pronunciation_assessed": False}
