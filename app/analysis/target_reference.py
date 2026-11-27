"""Find public references for the target sound at one aligned Korean syllable."""

import re
from typing import NamedTuple

from malbom_coach_evidence.phone_context import background, catalog

from app.coach.pronunciation_dictionary import lookup

from .feedback import PHONE
from .pronunciation import ON, PHONES, VOW, encode
from .rules import RULE, compatible


class Location(NamedTuple):
    position: int
    word: str
    offset: int
    target: str
    parts: tuple


def located_syllables(assessment):
    text = assessment.get("displayText", "")
    if not text or not any(s.get("charStart") is not None for s in assessment.get("segments", [])):
        return {}
    # The API can serve saved results without the optional analysis dependencies.
    try:
        from mecab import MeCab
    except ImportError:
        tokens = iter(())
    else:
        tokens = iter(MeCab().parse(text))
    token = next(tokens, None)
    locations = {}
    for span in re.finditer("[가-힣]+", text):
        parts = []
        while token and token.span.start < span.end():
            if span.start() <= token.span.start and token.span.end <= span.end():
                parts.append((token.surface, token.feature.pos, token.feature.expression))
            token = next(tokens, None)
        morphology = tuple(parts)
        for i in range(*span.span()):
            locations[i] = (span.group(), i - span.start(), morphology)
    result = {}
    for part in assessment.get("segments", []):
        i = part.get("charStart")
        if type(i) is not int or i not in locations or part.get("charEnd") != i + 1:
            continue
        word, offset, parts = locations[i]
        context = part.get("syllableContext")
        if context:
            if context.get("word") != word:
                continue
            target = context.get("target", "")
        else:
            # Older assessments persisted the selected syllable in the exact-location cue.
            cue = re.fullmatch(
                r"이 부분을 \[([가-힣])\]로 다시 읽어 보세요\.", part.get("practice") or ""
            )
            if not cue:
                continue
            target = cue[1]
        if isinstance(target, str) and re.fullmatch("[가-힣]", target):
            result[part["segmentId"]] = Location(i, word, offset, target, parts)
    return result


def dictionary_target(word, offset, target, parts):
    # A cited spelling must actually cover this position. Do not extend the
    # dictionary pronunciation to the following ending or to another word.
    if not parts:
        return None
    surface, tag, expression = parts[0]
    terms = [word]
    if tag.split("+")[0] in {"VV", "VA", "VX"}:
        # Search attested inflections, using the predicate identified in this
        # sentence. A suffix list would miss productive and irregular forms.
        terms.extend(word[:n] for n in range(len(word) - 1, offset, -1))
        root = expression.split("/")[0] if expression else surface
        if root.startswith(word[: offset + 1]):
            terms.append(root + "다")
    elif offset < len(surface) and word.startswith(surface):
        terms.append(surface)
    for term in dict.fromkeys(terms):
        record = lookup(term)
        if not record:
            continue
        matches = [
            (eid, entry)
            for eid, entry in record["entries"].items()
            if compatible(word, entry, parts) and (term == word or entry["pos"] != "확인 어형")
        ]
        if len(matches) != 1:
            continue
        eid, entry = matches[0]
        forms = [f.replace("ː", "") for f in entry["forms"]]
        if not forms or not all(len(f) == len(term) and f[offset] == target for f in forms):
            continue
        readings = ", ".join(f"[{f}]" for f in entry["forms"])
        return {
            "chunk_id": f"malbom:pronunciation:target:krdict:{eid}:{term}",
            "title": f"한국어기초사전 · {entry['lemma']}",
            "source_id": "nikl-krdict",
            "url": entry["source"],
            "license": "CC BY-SA 2.0 KR",
            "text": f"사전에서 확인한 ‘{term}’의 발음은 {readings}예요.",
            "display_policy": "paraphrase_only",
            "kind": "target_reference",
        }
    return None


def target_reference(location, part):
    _, word, offset, target, parts = location
    idx = part.get("targetPhoneId")
    if type(idx) is not int or not 0 < idx < len(PHONES):
        return None
    phone = PHONES[idx]
    try:
        if phone not in encode(target):
            return None
    except ValueError:
        return None
    if source := dictionary_target(word, offset, target, parts):
        return source
    name = PHONE[phone]
    if phone in ON:
        article, description = 2, f"‘{name}’은 한국어의 자음이에요."
    elif phone in VOW:
        article, description = 3, f"‘{name}’은 한국어의 모음이에요."
    else:
        return next(iter(background(catalog(), phone)), None)
    return {
        "chunk_id": f"malbom:pronunciation:target:{article}:{phone}",
        "source_id": "nikl-pronunciation",
        "url": RULE,
        "title": f"표준 발음법 제{article}항 · 목표 소리 {name}",
        "text": description,
        "display_policy": "paraphrase_only",
        "kind": "target_reference",
    }
