"""test_coach*.py 공용 도구. 합성 데이터와 저장소 상대 경로만 쓴다."""
import json
import os
import sys

TESTS = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(TESTS)
SCRIPTS = os.path.join(ROOT, "scripts")
FIX = os.path.join(TESTS, "fixtures", "coach")
ENABLED_JSON = os.path.join(ROOT, "data", "release", "enabled.json")
for p in (SCRIPTS, os.path.join(ROOT, "coach", "src")):  # 설치된 패키지가 있으면 그쪽이 먼저 잡힌다
    if p not in sys.path:
        sys.path.append(p)

import coach_evidence as ce  # noqa: E402
import malbom_coach_evidence as pkg  # noqa: E402


def jload(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def real_enabled():
    """실제 enabled.json. 이 헬퍼를 쓰는 시험은 합성(빈) 출처·청크와 짝지으므로, 실제 청크를 가리키는
    internal-test 항목은 비워 둔다. 공개 단계(stage-1, stage-2)는 있는 그대로이며 비어 있어야 한다."""
    enabled = jload(ENABLED_JSON)
    enabled["internal-test"] = {"items": [], "risk_acceptance": {}, "decision": None}
    return enabled


def fixture(name):
    return jload(os.path.join(FIX, name))


def pilot_release():
    return ce.build_internal_pilot_release(allow_internal_pilot=True)


def pilot_report(**over):
    """Max 형식의 합성 평가: 목표 '학문 앞날'(NFC), 0번 '학'에 확정 차이."""
    r = {"utterance_id": "pilot-01", "target_text": "학문 앞날", "assessment_source": "validated_comparison",
         "assessment": "difference",
         "differences": [{"utterance_id": "pilot-01", "target_char_index": 0, "target_syllable": "학"}]}
    r.update(over)
    return r


REF18 = {"target_char_index": 0, "target_syllable": "학", "problem_code": "PILOT_NASALIZATION_18"}
APPROVED18 = [{"evidence_id": "KN-PRON-18", "version": "v1"}]
