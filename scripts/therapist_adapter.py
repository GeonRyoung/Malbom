"""Deterministic therapist cards; not an ASR classifier or authorization layer."""
from collections.abc import Mapping
from types import MappingProxyType
from unicodedata import normalize
import re

SCHEMA_VERSION = "therapist-card.v1-draft"
CODE_TEXT = MappingProxyType({
    "TARGET_MATCH": "목표와의 차이가 보고되지 않았습니다.",
    "SYLLABLE_DIFFERENCE": "표시된 목표 음절에서 분석상 차이가 보고되었습니다. 치료사가 확인해 주세요.",
    "REVIEW_REQUIRED": "음절별 판정을 보류합니다. 치료사가 확인해 주세요.",
})
_REF = re.compile(r"[A-Za-z0-9_-]{1,128}")


def to_therapist_card(report: Mapping) -> dict:
    """Project a trusted, utterance-bound assessment onto fixed codes and text.

    Reject invalid identity; withhold judgment on unsupported or inconsistent evidence.
    This function does not authenticate the caller, approve disclosure, or infer a
    clinical finding, an alignment, or a pronunciation rule.
    """
    if not isinstance(report, Mapping):
        raise ValueError("assessment mapping required")
    ref = report.get("utterance_id")
    if not isinstance(ref, str) or not _REF.fullmatch(ref):
        raise ValueError("opaque utterance_id required")

    def card(code: str, syllables: list) -> dict:
        return {"schema_version": SCHEMA_VERSION, "utterance_id": ref,
                "code": code, "message": CODE_TEXT[code], "syllables": syllables}

    def hold() -> dict:
        return card("REVIEW_REQUIRED", [])

    target = report.get("target_text")
    verdict = report.get("assessment")
    rows = report.get("differences")
    if (report.get("assessment_source") != "validated_comparison"
            or not isinstance(target, str) or not target or len(target) > 1024
            or normalize("NFC", target) != target
            or not any("가" <= ch <= "힣" for ch in target)
            or not isinstance(rows, list)):
        return hold()
    if verdict == "match" and not rows:
        return card("TARGET_MATCH", [])
    if verdict != "difference" or not rows or len(rows) > len(target):
        return hold()

    by_index = {}
    for row in rows:
        if not isinstance(row, Mapping) or row.get("utterance_id") != ref:
            return hold()
        i = row.get("target_char_index")
        if type(i) is not int or not 0 <= i < len(target) or i in by_index:
            return hold()
        ch = target[i]
        if not "가" <= ch <= "힣" or row.get("target_syllable") != ch:
            return hold()
        by_index[i] = {"target_char_index": i, "target_syllable": ch,
                       "code": "SYLLABLE_DIFFERENCE"}
    return card("SYLLABLE_DIFFERENCE", [by_index[i] for i in sorted(by_index)])


def card_from_contextual_comparison(utterance_id: str, comparison: Mapping) -> dict:
    """Project the real build_pairs result, which is always recognition-only.

    Neither edit operations, reference provenance, nor RAG rules validate the
    observed pronunciation. No contextual pair index is a validated card ref.
    """
    return to_therapist_card({
        "utterance_id": utterance_id,
        "target_text": comparison["text"],
        "assessment_source": "asr_only",
        "assessment": "uncertain",
        "differences": [],
    })
