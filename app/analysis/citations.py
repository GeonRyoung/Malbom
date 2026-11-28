"""Select pronunciation citations for display in new and saved feedback."""

import re

SAME_READING = re.compile(
    r"(?:사전에서 확인한 )?‘(?P<word>[^’]+)’의 (?:사전 )?발음은 "
    r"\[(?P=word)\](?:, \[(?P=word)\])*예요\.\Z"
)


def sound_class_definition(key):
    return key.startswith(("malbom:pronunciation:target:2:", "malbom:pronunciation:target:3:"))


def redundant_citation(item):
    key = item["chunk_id"]
    if sound_class_definition(key):
        return True
    if not key.startswith(("malbom:pronunciation:krdict:", "malbom:pronunciation:target:krdict:")):
        return False
    # Both formats are in saved drafts. In an inflected form the cited word can
    # differ from the dictionary lemma in the title, and an ID can end in a reading.
    return bool(SAME_READING.fullmatch(item.get("text") or ""))


def visible_card(card):
    # Stored summary cards have the citation title and excerpt but no evidence IDs.
    location, _, source = card["title"].partition(" · ")
    if source == "국립국어원 한국어기초사전" and (match := SAME_READING.search(card["message"])):
        observation = card["message"][: match.start()].strip()
        if observation:
            return {"title": f"{location} · 음소 비교", "message": observation}
    return card


def visible_summary(summary):
    if not summary or "feedbackCards" not in summary:
        return summary
    return {**summary, "feedbackCards": [visible_card(card) for card in summary["feedbackCards"]]}


def redundant_sources(data):
    return {
        e["chunk_id"]: e
        for e in data.get("evidence", [])
        if e.get("display_policy") in ("paraphrase_only", "verbatim") and redundant_citation(e)
    }


def visible_assessment(data):
    hidden = redundant_sources(data)
    if not hidden:
        return data
    result = {**data, "evidence": [e for e in data["evidence"] if e["chunk_id"] not in hidden]}
    for field in ("segments", "unlocatedInsertions", "acceptedAlternatives", "practiceNotes"):
        if field not in data:
            continue
        rows = []
        for row in data[field]:
            keys = row.get("evidenceIds", [])
            removed = [key for key in keys if key in hidden]
            if removed:
                row = {**row, "evidenceIds": [key for key in keys if key not in hidden]}
                if field == "practiceNotes":
                    text = row["explanation"]
                    for key in removed:
                        if excerpt := hidden[key].get("text"):
                            text = text.replace(excerpt, "")
                    row["explanation"] = " ".join(text.split())
            rows.append(row)
        result[field] = rows
    return result
