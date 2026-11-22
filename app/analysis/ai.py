import math
from functools import lru_cache

from fastapi import Depends, FastAPI
from pydantic import BaseModel, Field

from app.api.v1.analysis import AnalysisInput

from .alignment import align_phones
from .feedback import explain_sentence
from .internal import authenticate
from .pronunciation import PHONES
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
    for index, event in enumerate(events):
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
        "rawPer": sum(e["operation"] != "match" for e in events) / len(target),
        "segments": segments,
        "evidence": [],
        "decision": "difficult_to_assess" if uncertain else "close_to_target",
        "summary": fb["summary"] if observations else "인식된 음소가 없어 다시 읽어 보세요.",
    }
