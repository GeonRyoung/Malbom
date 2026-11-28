"""Retrieve source-linked pronunciation notes using aligned sounds and spelling."""

import json
import os
from functools import lru_cache
from importlib.resources import files
from math import sqrt


# Team-written notes that no expert has reviewed stay off unless this variable is "1".
UNREVIEWED_FLAG = "MALBOM_COACH_UNREVIEWED_NOTES"


def unreviewed_enabled():
    return os.environ.get(UNREVIEWED_FLAG) == "1"


@lru_cache(maxsize=1)
def catalog():
    path = files(__package__).joinpath("data/context/pronunciation.json")
    return json.loads(path.read_text(encoding="utf-8"))


def spelling(text, index):
    if not 0 <= index < len(text) or not "가" <= text[index] <= "힣":
        return None, None
    value = ord(text[index]) - ord("가")
    onset = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"[value // 588]
    coda = "·ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"[value % 28]
    return onset, coda


@lru_cache(maxsize=1)
def rule_vectors():
    """Sparse binary vectors over the rule catalog's phone and spelling features."""
    rows = []
    for entry in catalog()["entries"]:
        features = {(field, value) for field, values in entry.items() if field != "article"
                    for value in (values if isinstance(values, list) else [values])}
        rows.append((entry, features))
    return rows


def retrieve(text, target, prediction, event):
    """Indices refer to the full selected target and the decoded prediction."""
    pos, heard, char = event.reference_index, event.predicted_index, event.char_start
    if not prediction or not 0 <= char <= len(text):
        return []
    index = catalog()
    if event.operation == "deletion" and heard is None and pos is not None and 0 <= pos < len(target):
        return unreviewed_notes(index, target[pos]) or background(index, target[pos])
    if event.operation == "insertion" and pos is None and heard is not None and 0 <= heard < len(prediction):
        return background(index, prediction[heard])
    if (event.operation != "substitution" or pos is None or not 0 <= pos < len(target)
            or heard is None or not 0 <= heard < len(prediction) or char == len(text)):
        return []
    onset, coda = spelling(text, char)
    context = {
        "target": target[pos], "observed": prediction[heard],
        "spellingOnset": onset, "spellingCoda": coda,
        "previousCoda": spelling(text, char - 1)[1], "nextOnset": spelling(text, char + 1)[0],
        "left": target[pos - 1] if pos else None,
        "right": target[pos + 1] if pos + 1 < len(target) else None,
    }
    query = {(field, value) for field, value in context.items() if value is not None}
    # Query norm is constant within one search. Verify every condition after ranking.
    ranked = sorted(rule_vectors(), key=lambda row: len(query & row[1]) / sqrt(len(row[1])),
                    reverse=True)
    articles = {}
    for entry, features in ranked:
        if all((field, context.get(field)) in features for field in entry if field != "article"):
            article = str(entry["article"])
            articles[article] = note(index, article)
    return list(articles.values())


def background(index, phone):
    for article, phones in index["background"].items():
        if phone in phones:
            return [note(index, article)]
    return []


def note(index, article):
    return {
        "chunk_id": "malbom:pronunciation:" + article,
        "source_id": "nikl-pronunciation", "url": index["source"],
        "title": "국립국어원 표준 발음법 제" + article + "항",
        "kind": "phone_inventory" if article in index["background"] else "context_rule",
        "text": index["articles"][article], "display_policy": "paraphrase_only",
    }


def unreviewed_notes(index, phone):
    """Flag-gated; only retrieve() reads the flag, so background() keeps its old behavior."""
    if not unreviewed_enabled():
        return []
    return [unreviewed_note(index, key) for key, item in index.get("unreviewed_notes", {}).items()
            if phone in item["phones"]]


def unreviewed_note(index, key):
    item = index["unreviewed_notes"][key]
    return {
        "chunk_id": "malbom:pronunciation:" + item["article"] + "-" + key,
        "source_id": "malbom-team-note", "url": index["source"],
        "title": item["title"], "kind": "articulation_note",
        "text": item["text"], "display_policy": "paraphrase_only",
    }
