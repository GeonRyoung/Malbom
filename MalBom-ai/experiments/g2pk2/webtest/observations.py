"""Local contract fixture. The reference is selected by the server, not the browser."""

from scripts.phone_recognition import comparison
from pronunciation import PHONES
from variants import nearest
from sentence_feedback import explain_sentence
from media_lab import LabError

MODEL_VERSION = "olkavs-g2pk2-epoch7-v1"
FIXTURE_TEXT = "밤"
MAX_MS = 20_000


def validate(payload):
    if set(payload) != {"modelVersion", "practiceDurationMs", "utteranceDurationMs", "observations"}:
        raise LabError("요청 필드를 확인하세요.", "invalid_fields")
    if payload["modelVersion"] != MODEL_VERSION:
        raise LabError("지원하지 않는 모델입니다.", "unsupported_model")
    practice, duration = payload["practiceDurationMs"], payload["utteranceDurationMs"]
    if type(practice) is not int or type(duration) is not int or not 0 < duration <= practice <= MAX_MS:
        raise LabError("발화 및 연습 시간을 확인하세요.", "invalid_duration")
    items = payload["observations"]
    if not isinstance(items, list) or len(items) > 1024:
        raise LabError("관측 음소 배열을 확인하세요.", "invalid_observations")
    last_end = 0
    for obs in items:
        if not isinstance(obs, dict) or set(obs) != {"phoneId", "startMs", "endMs", "confidence"}:
            raise LabError("음소 필드를 확인하세요.", "invalid_observation")
        pid, start, end, confidence = (obs[k] for k in ("phoneId", "startMs", "endMs", "confidence"))
        if type(pid) is not int or not 0 < pid < len(PHONES):
            raise LabError("미등록 또는 blank 음소입니다.", "invalid_phone")
        if type(start) is not int or type(end) is not int or not last_end <= start < end <= duration:
            raise LabError("음소 구간의 순서 또는 범위를 확인하세요.", "invalid_interval")
        if type(confidence) not in (int, float) or not 0 <= confidence <= 1:
            raise LabError("인식 신뢰도의 범위를 확인하세요.", "invalid_confidence")
        last_end = end
    return items


def compare_fixture(lab, payload):
    observations = validate(payload)
    ref = lab.label_text(FIXTURE_TEXT)
    ids = [o["phoneId"] for o in observations]
    target, _, _, selected = nearest(ref, ids)
    ref.update(phones=[PHONES[i] for i in target], phone_ids=target, selected_alternatives=selected)
    prediction = {"phones": [PHONES[i] for i in ids]}
    diff = comparison(ref["phones"], prediction["phones"])
    observed_index = 0
    for index, event in enumerate(diff["alignment"]):
        obs = observations[observed_index] if event["predicted"] is not None else None
        event.update(segmentId=f"s{index}", observedInterval=None, playbackInterval=None)
        if obs is not None:
            interval = {"startMs": obs["startMs"], "endMs": obs["endMs"]}
            event.update(observedInterval=interval, playbackInterval=interval, confidence=obs["confidence"])
            observed_index += 1
        else:
            left = observations[observed_index - 1] if observed_index else None
            right = observations[observed_index] if observed_index < len(observations) else None
            if left or right:
                event["playbackInterval"] = {"startMs": (left or right)["startMs"], "endMs": (right or left)["endMs"]}
    feedback = explain_sentence(ref, prediction, diff)
    if not observations:
        feedback.update(judgement="difficult_to_assess", findings=[],
                        summary="인식된 음소가 없어 비교하기 어려워요. 한 번 더 읽어 보세요.")
    return {"contentText": FIXTURE_TEXT, "modelVersion": MODEL_VERSION,
            "prediction": prediction, "reference": ref, "comparison": diff, "sentence_feedback": feedback}
