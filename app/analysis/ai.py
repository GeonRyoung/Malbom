import math
from functools import lru_cache

from fastapi import Depends, FastAPI
from pydantic import BaseModel, Field

from app.api.v1.analysis import AnalysisInput

from .alignment import align_phones
from .feedback import PHONE, explain_sentence
from .internal import authenticate
from .pronunciation import PHONES, encode
from .reference import Reference
from .rules import RULE
from .variants import nearest

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


@lru_cache(maxsize=1)
def engine():
    return Reference()


@app.get("/health")
def health():
    return {"ready": bool(engine().label_text("밤")["phones"])}


class Compare(BaseModel):
    text: str = Field(min_length=1, max_length=200)
    input: AnalysisInput


def matched_variants(ref, choices, words, events, positions, observations):
    if not choices or not words:
        return []
    selected = {v["word_index"]: v for v in choices}
    uncertain = set()
    cursor = 0
    for event, pos in zip(events, positions, strict=True):
        if event["operation"] == "insertion":
            uncertain.update((cursor - 1, cursor))
            continue
        if event["operation"] != "match" or observations[pos].confidence < 0.5:
            uncertain.add(cursor)
        cursor += 1
    output = []
    cursor = 0
    for i, word in enumerate(words):
        end = cursor + sum(len(encode(s)) for s in word["form"].split())
        if i in selected and not word["review"] and uncertain.isdisjoint(range(cursor, end)):
            variant = next(v for v in ref["variants"] if v["word_index"] == i)
            output.append(
                {
                    **selected[i],
                    "start": word["start"],
                    "end": word["end"],
                    "canonical": variant["forms"][0],
                    "sources": variant["sources"],
                }
            )
        cursor = end
    return output


@app.post("/compare", dependencies=[Depends(authenticate)])
def compare(body: Compare):
    data = body.input
    observations = data.observations
    ref = engine().label_text(body.text)
    if math.prod(len(v["ids"]) for v in ref["variants"]) > 4096:
        raise ValueError("reference alternatives exceed the supported range")
    ids = [o.phone_id for o in observations]
    target, _, _, choices = nearest(ref, ids)
    ref.update(phones=[PHONES[i] for i in target], selected_alternatives=choices)
    events = []
    positions = []
    cursor = 0
    for left, right in align_phones(target, ids):
        op = (
            "match"
            if left == right
            else "insertion"
            if left is None
            else "deletion"
            if right is None
            else "substitution"
        )
        events.append(
            {
                "operation": op,
                "reference": PHONES[left] if left else None,
                "predicted": PHONES[right] if right else None,
            }
        )
        positions.append(cursor)
        cursor += int(right is not None)
    fb = explain_sentence(ref, {"phones": [PHONES[i] for i in ids]}, {"alignment": events})
    findings = {f["event"]: f for f in fb["findings"]}
    segments = []
    target_cursor = 0
    for index, event in enumerate(events):
        target_index = target_cursor if event["reference"] else None
        target_cursor += int(target_index is not None)
        if index in fb["ignored_insertion_events"]:
            continue
        pos = positions[index]
        obs = observations[pos] if event["predicted"] else None
        interval = {"startMs": obs.start_ms, "endMs": obs.end_ms} if obs else None
        neighbors = observations[max(0, pos - 1) : pos + 1]
        playback = interval or (
            {"startMs": neighbors[0].start_ms, "endMs": neighbors[-1].end_ms} if neighbors else None
        )
        finding = findings.get(index, {})
        wi = finding.get("word_index")
        lookup = None
        start, end = finding.get("start"), finding.get("end")
        exact_word = (
            wi is not None
            and start is not None
            and end == start + 1
            and not fb["words"][wi]["review"]
        )
        if exact_word or (finding.get("boundary") and start is not None):
            lookup = {
                "reference_index": target_index,
                "predicted_index": pos if obs else None,
                "char_start": start,
            }
            if exact_word:
                word = fb["words"][wi]
                lookup.update(word_start=word["start"], word_end=word["end"], surface=word["form"])
        rules = []
        if wi is not None:
            for variant in ref["variants"]:
                if variant["word_index"] == wi and RULE in variant["sources"]:
                    if variant["word"].startswith(("맛있", "멋있")):
                        rules.append("SPR-15")
                    if variant["word"].endswith("의"):
                        rules.append("SPR-5")
        segments.append(
            {
                "segmentId": f"s{index}",
                "operation": event["operation"],
                "targetPhoneId": PHONES.index(event["reference"]) if event["reference"] else None,
                "observedPhoneId": obs.phone_id if obs else None,
                "observedInterval": interval,
                "playbackInterval": playback,
                "confidence": obs.confidence if obs else None,
                "charStart": finding.get("start"),
                "charEnd": finding.get("end"),
                "message": finding.get("message"),
                "practice": finding.get("practice"),
                "ruleIds": rules,
                "lookup": lookup,
                "evidenceIds": [],
            }
        )
    uncertain = (
        not observations
        or not fb["words"]
        or any(w["review"] for w in fb["words"])
        or any(o.confidence < 0.5 for o in observations)
        or bool(findings)
    )
    return {
        "modelVersion": data.model_version,
        "vocabularyVersion": "olkavs-46-v1",
        "displayText": fb["text"],
        "targetPhoneIds": target,
        "observedPhoneIds": ids,
        "acceptedAlternatives": matched_variants(
            ref, choices, fb["words"], events, positions, observations
        ),
        "unlocatedInsertions": [
            {
                "segmentId": f"s{i}",
                "operation": "insertion",
                "message": f"‘{PHONE[events[i]['predicted']]}’ 소리의 삽입 위치를 확인해 주세요.",
                "observedInterval": {
                    "startMs": observations[positions[i]].start_ms,
                    "endMs": observations[positions[i]].end_ms,
                },
            }
            for i in sorted(fb["ignored_insertion_events"])
        ],
        "rawPer": sum(e["operation"] != "match" for e in events) / len(target),
        "segments": segments,
        "evidence": [],
        "decision": "difficult_to_assess" if uncertain else "close_to_target",
        "summary": fb["summary"] if observations else "인식된 음소가 없어 다시 읽어 보세요.",
    }
