import json
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI
from malbom_coach_evidence.phone_context import catalog, note, retrieve, spelling
from pydantic import BaseModel, Field

from app.coach.public_reference import PublicReferenceSearch

from .internal import authenticate
from .rules import RULE
from .syllables import connected_speech_note, matches_whole_syllable, syllable_context

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
released = json.loads(Path(__file__).with_name("released.json").read_text(encoding="utf8"))
reference = PublicReferenceSearch()
lexicon = json.loads(Path(__file__).with_name("lexicon.json").read_text(encoding="utf8"))


class PhoneEvent(BaseModel):
    segment_id: str = Field(pattern=r"^s[0-9]+$")
    operation: Literal["substitution", "deletion", "insertion"]
    reference_index: int | None = Field(ge=0)
    predicted_index: int | None = Field(ge=0)
    char_start: int = Field(ge=0)
    word_start: int | None = Field(default=None, ge=0)
    word_end: int | None = Field(default=None, ge=0)
    surface: str | None = Field(default=None, max_length=300)


class SyllableGroup(BaseModel):
    word: str = Field(min_length=1, max_length=300)
    target: str = Field(min_length=1, max_length=1)
    previous: str = Field(max_length=1)
    next: str = Field(max_length=1)
    events: list[PhoneEvent] = Field(min_length=1, max_length=3072)


class PhoneContext(BaseModel):
    text: str = Field(max_length=2048)
    target: list[str] = Field(max_length=2048)
    prediction: list[str] = Field(max_length=1024)
    events: list[PhoneEvent] = Field(max_length=3072)
    syllables: list[SyllableGroup] = Field(default_factory=list, max_length=300)


class VariantQuery(BaseModel):
    word_index: int = Field(ge=0)
    word: str = Field(min_length=1, max_length=200)
    canonical: str = Field(min_length=1, max_length=200)
    accepted: str = Field(min_length=1, max_length=200)
    sources: list[str] = Field(max_length=128)


class EvidenceQuery(BaseModel):
    rule_ids: list[str] = Field(max_length=128)
    context: PhoneContext | None = None
    variants: list[VariantQuery] = Field(default_factory=list, max_length=200)


class ReferenceQuery(BaseModel, extra="forbid"):
    question: str = Field(min_length=1, max_length=300)


def dictionary_note(text, event):
    """Cite an unambiguous headword only if its dictionary form fits this sentence."""
    start, end = event.word_start, event.word_end
    if start is None or end is None or not start <= event.char_start < end <= len(text):
        return []
    word = text[start:end]
    return dictionary_forms(word, event.surface)


def dictionary_forms(word, surface, *, sources=None):
    record = lexicon.get(word)
    if not record or record["ambiguous"]:
        return []
    for entry_id, entry in record["entries"].items():
        if (
            entry["lemma"] == word
            and surface in entry["forms"]
            and (sources is None or entry["source"] in sources)
        ):
            return [
                {
                    "chunk_id": f"malbom:pronunciation:krdict:{entry_id}:{surface}",
                    "source_id": "nikl-krdict",
                    "url": entry["source"],
                    "kind": "dictionary",
                    "title": "국립국어원 한국어기초사전",
                    "text": f"‘{word}’의 사전 발음은 "
                    + ", ".join(f"[{f}]" for f in entry["forms"])
                    + "예요.",
                    "display_policy": "paraphrase_only",
                    "license": "CC BY-SA 2.0 KR",
                }
            ]
    return []


def variant_notes(variant):
    notes = dictionary_forms(variant.word, variant.accepted, sources=variant.sources)
    if RULE not in variant.sources:
        return notes
    base, alt = variant.canonical, variant.accepted
    # The labeler checks morphology; cite only the alternation this rule licenses.
    if (
        variant.word.endswith("의")
        and base[:-1] == alt[:-1]
        and {base[-1], alt[-1]} == {"의", "에"}
    ):
        notes.append(note(catalog(), "5"))
    if (
        variant.word.startswith(("맛있", "멋있"))
        and len(base) == len(alt)
        and len(base) >= 2
        and base[0] == alt[0]
        and base[2:] == alt[2:]
        and {spelling(base, 1)[0], spelling(alt, 1)[0]} == {"ㄷ", "ㅅ"}
        and (ord(base[1]) - ord(alt[1])) % 588 == 0
    ):
        notes.append(note(catalog(), "15"))
    return notes


@app.post("/reference", dependencies=[Depends(authenticate)])
def public_reference(query: ReferenceQuery):
    return reference.lookup(query.question)


@app.get("/health")
def health():
    return {"ready": True, "releasedRules": len(released)}


@app.post("/evidence", dependencies=[Depends(authenticate)])
def evidence(query: EvidenceQuery):
    bundles = {rule: released[rule] for rule in set(query.rule_ids) if rule in released}
    for variant in query.variants:
        notes = variant_notes(variant)
        if notes:
            bundles[f"v{variant.word_index}"] = notes
    if context := query.context:
        for group in context.syllables:
            first = group.events[0]
            expected = syllable_context(
                context.text, first.char_start, first.word_start, first.word_end, first.surface
            )
            if expected != group.model_dump(exclude={"events"}) or any(
                (e.char_start, e.word_start, e.word_end, e.surface)
                != (first.char_start, first.word_start, first.word_end, first.surface)
                for e in group.events
            ):
                continue
            # A whole missing syllable offers no observed sound for a rule comparison.
            # An inventory note for its coda would misdescribe the missing onset/vowel.
            indices = [e.reference_index for e in group.events]
            if all(
                e.operation == "deletion" and e.predicted_index is None for e in group.events
            ) and all(i is not None and i < len(context.target) for i in indices):
                if matches_whole_syllable(group.target, (context.target[i] for i in indices)):
                    continue
            # Resolve the word once. Keep each rule tied to the sound it explains.
            dictionary = dictionary_note(context.text, first) if context.prediction else []
            for event in group.events:
                hits = retrieve(context.text, context.target, context.prediction, event)
                if not hits and group.next and event.char_start + 1 == event.word_end:
                    tail = context.text[event.word_end :]
                    if tail.startswith((" ", "\t")):
                        joined = context.text[: event.word_end] + tail.lstrip(" \t")
                        conditional = retrieve(joined, context.target, context.prediction, event)
                        if any(h["chunk_id"] == "malbom:pronunciation:18" for h in conditional):
                            hits = [connected_speech_note()]
                if hits or dictionary:
                    bundles[event.segment_id] = [*hits, *dictionary]
        for event in context.events:
            hits = retrieve(context.text, context.target, context.prediction, event)
            if not hits and context.prediction:
                hits = dictionary_note(context.text, event)
            if hits:
                bundles[event.segment_id] = hits
    return bundles
