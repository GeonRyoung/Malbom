"""Spelling context for a difference mapped to one syllable of a selected word form."""

from .pronunciation import encode


def matches_whole_syllable(target, phones):
    try:
        return tuple(phones) == encode(target)
    except ValueError:
        return False


def syllable_context(text, position, start, end, surface):
    if not (
        isinstance(start, int)
        and isinstance(end, int)
        and isinstance(surface, str)
        and start <= position < end <= len(text)
        and start >= 0
        and end - start == len(surface)
    ):
        return None
    left = text[:position].rstrip(" \t")[-1:]
    right = text[position + 1 :].lstrip(" \t")[:1]
    return {
        "word": text[start:end],
        "target": surface[position - start],
        "previous": left if "가" <= left <= "힣" else "",
        "next": right if "가" <= right <= "힣" else "",
    }


def connected_speech_note():
    return {
        "chunk_id": "malbom:pronunciation:18-connected",
        "source_id": "nikl-pronunciation",
        "url": "https://www.korean.go.kr/kornorms/regltn/regltnView.do?regltn_code=0002",
        "kind": "conditional_rule",
        "title": "국립국어원 표준 발음법 제18항 붙임",
        "text": "두 낱말을 이어 읽으면 뒤의 ㄴ이나 ㅁ 때문에 앞 받침이 바뀔 수 있어요. "
        "이 녹음에서 두 낱말 사이를 쉬었는지 확인해 주세요.",
        "display_policy": "paraphrase_only",
    }


def difference_groups(data):
    groups = {}
    for segment in [*data.get("segments", []), *data.get("unlocatedInsertions", [])]:
        if segment.get("operation") not in {"substitution", "insertion", "deletion"}:
            continue
        start, end = segment.get("charStart"), segment.get("charEnd")
        located = (
            isinstance(start, int) and 0 <= start < len(data["displayText"]) and end == start + 1
        )
        key = start if located else segment["segmentId"]
        groups.setdefault(key, []).append(segment)
    return groups
