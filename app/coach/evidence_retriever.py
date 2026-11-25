"""Draft LangChain retriever over release-enabled, curated, therapist-approved evidence.

Standalone draft (not integrated into MalBom-rag). Fail-closed by design:
an evidence excerpt is returned only if ALL of the following hold:
  1. the request is a validated, confirmed syllable *difference* (assessment_source ==
     "validated_comparison"); match / uncertain / asr_only never reach the store;
  2. the evidence (id, version) is listed in the release manifest stages chosen by the caller;
  3. the curated record marks the evidence as `citable` (strict boolean True);
  4. the exact (evidence_id, version) is in the therapist-approved set supplied by the server;
  5. the evidence declares the server-approved problem code (and the syllable, if restricted).
The free-text question is never a retrieval input. Syllable references alone never select a
rule; the approved problem code must be supplied by the caller (Max's dictionary / WAS).

INTEGRATION ASSUMPTIONS (unverified against Windows checkouts):
  A1 data/release/enabled.json holds three stages, each with an `items` list; items are
     either "id", "id@version" or {"evidence_id"|"id": ..., "version": ...}.
  A2 curated evidence records use the schema documented in README.md (not the real
     scripts/evidence.py schema).
  A3 Problem-code strings come from Max's dictionary; here only the shape is checked.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any
from unicodedata import normalize

from langchain_core.callbacks import (
    AsyncCallbackManagerForRetrieverRun,
    CallbackManagerForRetrieverRun,
)
from langchain_core.documents import Document
from langchain_core.retrievers import BaseRetriever
from pydantic import ConfigDict

from app.coach.relevance import valid_label

SCHEMA_VERSION = "evidence-retrieval.v1-draft"
MAX_EXCERPT_CHARS = 500
MAX_TARGET_CHARS = 1024
MAX_QUESTION_CHARS = 500
MAX_REFS = 32

_ID = re.compile(r"[A-Za-z0-9_.-]{1,128}")
_UTT = re.compile(r"[A-Za-z0-9_-]{1,128}")
_CODE = re.compile(r"[A-Z][A-Z0-9_]{1,63}")

# Reason codes are for logs/tests only; WAS must treat every non-"ok" status identically
# (fixed card, no generated explanation) so callers cannot probe why evidence is missing.
OK = "ok"
NO_EVIDENCE = "no_evidence"
INVALID_REQUEST = "invalid_request"


class EvidenceDataError(ValueError):
    """Curated evidence or release manifest is malformed (fail closed at load time)."""


def _is_hangul(ch: str) -> bool:
    return "\uac00" <= ch <= "\ud7a3"


def _check_id(value: Any, what: str) -> str:
    if not isinstance(value, str) or not _ID.fullmatch(value):
        raise EvidenceDataError(f"invalid {what}")
    return value


# ---------------------------------------------------------------- release manifest
@dataclass(frozen=True)
class ReleaseManifest:
    """Snapshot of release-enabled evidence keys: (evidence_id, version | None)."""

    entries: frozenset

    @classmethod
    def from_mapping(cls, data: Any, *, stages: Sequence[str]) -> ReleaseManifest:
        """Build from an enabled.json-like mapping.

        `stages` is required and keyword-only: the integrator must decide which
        release stages count as deployed. Unknown stage names raise instead of being ignored.
        """
        if isinstance(stages, str) or not stages:
            raise EvidenceDataError("explicit non-empty stages sequence required")
        if not isinstance(data, Mapping):
            raise EvidenceDataError("manifest mapping required")
        container = data.get("stages", data)
        by_name: dict[str, Any] = {}
        if isinstance(container, Mapping):
            by_name = dict(container)
        elif isinstance(container, list):
            for st in container:
                if isinstance(st, Mapping) and isinstance(st.get("name"), str):
                    by_name[st["name"]] = st
        else:
            raise EvidenceDataError("unrecognised manifest shape")
        entries = set()
        for name in stages:
            if name not in by_name:
                raise EvidenceDataError(f"unknown release stage: {name}")
            stage = by_name[name]
            items = stage.get("items") if isinstance(stage, Mapping) else stage
            if not isinstance(items, list):
                raise EvidenceDataError(f"stage {name}: items list required")
            for item in items:
                entries.add(cls._parse_item(item))
        return cls(frozenset(entries))

    @staticmethod
    def _parse_item(item: Any):
        if isinstance(item, str):
            eid, _, ver = item.partition("@")
            return (_check_id(eid, "manifest evidence id"), ver or None)
        if isinstance(item, Mapping):
            eid = item.get("evidence_id", item.get("id"))
            ver = item.get("version")
            if ver is not None and (not isinstance(ver, str) or not ver):
                raise EvidenceDataError("invalid manifest version")
            return (_check_id(eid, "manifest evidence id"), ver)
        raise EvidenceDataError("invalid manifest item")

    def enables(self, evidence_id: str, version: str) -> bool:
        return (evidence_id, version) in self.entries or (evidence_id, None) in self.entries

    def __len__(self) -> int:
        return len(self.entries)


# ---------------------------------------------------------------- curated evidence
@dataclass(frozen=True)
class Excerpt:
    excerpt_id: str
    text: str
    caregiver_intent: str | None = None


@dataclass(frozen=True)
class EvidenceRecord:
    evidence_id: str
    version: str
    problem_codes: frozenset
    citable: bool
    excerpts: tuple
    source_id: str | None = None
    syllables: frozenset | None = None  # None = not syllable-restricted


def _parse_record(raw: Any) -> EvidenceRecord:
    if not isinstance(raw, Mapping):
        raise EvidenceDataError("evidence record mapping required")
    eid = _check_id(raw.get("evidence_id"), "evidence_id")
    ver = raw.get("version")
    if not isinstance(ver, str) or not ver or "@" in ver or len(ver) > 64:
        raise EvidenceDataError(f"{eid}: invalid version")
    codes = raw.get("problem_codes")
    if (
        not isinstance(codes, list)
        or not codes
        or not all(isinstance(c, str) and _CODE.fullmatch(c) for c in codes)
    ):
        raise EvidenceDataError(f"{eid}: invalid problem_codes")
    if type(raw.get("citable")) is not bool:
        raise EvidenceDataError(f"{eid}: citable must be a boolean")
    exs = raw.get("excerpts")
    if not isinstance(exs, list) or not exs:
        raise EvidenceDataError(f"{eid}: excerpts required")
    parsed, seen = [], set()
    for ex in exs:
        if not isinstance(ex, Mapping):
            raise EvidenceDataError(f"{eid}: invalid excerpt")
        xid, text = ex.get("excerpt_id"), ex.get("text")
        _check_id(xid, "excerpt_id")
        if (
            not isinstance(text, str)
            or not text.strip()
            or len(text) > MAX_EXCERPT_CHARS
            or xid in seen
        ):
            raise EvidenceDataError(f"{eid}: invalid or duplicate excerpt")
        seen.add(xid)
        label = ex.get("caregiver_intent")
        if "caregiver_intent" in ex and not valid_label(label):
            raise EvidenceDataError(f"{eid}: invalid caregiver_intent")
        parsed.append(Excerpt(xid, text, label))
    src = raw.get("source_id")
    if src is not None:
        _check_id(src, "source_id")
    sy = raw.get("syllables")
    sylset = None
    if sy is not None:
        if (
            not isinstance(sy, list)
            or not sy
            or not all(isinstance(s, str) and len(s) == 1 and _is_hangul(s) for s in sy)
        ):
            raise EvidenceDataError(f"{eid}: invalid syllables")
        sylset = frozenset(sy)
    return EvidenceRecord(eid, ver, frozenset(codes), raw["citable"], tuple(parsed), src, sylset)


def _unique_fields(pairs):
    fields = {}
    for key, value in pairs:
        if key in fields:
            raise EvidenceDataError("duplicate evidence JSON key")
        fields[key] = value
    return fields


class EvidenceStore:
    """Immutable in-memory index of curated records keyed by (evidence_id, version)."""

    def __init__(self, records: Iterable[Mapping]):
        index: dict = {}
        for raw in records:
            rec = _parse_record(raw)
            key = (rec.evidence_id, rec.version)
            if key in index:
                raise EvidenceDataError(f"duplicate evidence {rec.evidence_id}@{rec.version}")
            index[key] = rec
        self._index = index
        self.lookups = 0  # observability for tests: calls that touched the store

    @classmethod
    def from_json_file(cls, path: str) -> EvidenceStore:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh, object_pairs_hook=_unique_fields)
        recs = data.get("evidence") if isinstance(data, Mapping) else data
        if not isinstance(recs, list):
            raise EvidenceDataError("evidence list required")
        return cls(recs)

    def get(self, evidence_id: str, version: str) -> EvidenceRecord | None:
        self.lookups += 1
        return self._index.get((evidence_id, version))

    def __len__(self) -> int:
        return len(self._index)


# ---------------------------------------------------------------- request / result
@dataclass(frozen=True)
class SyllableRef:
    target_char_index: int
    target_syllable: str
    problem_code: str


@dataclass(frozen=True)
class RetrievalRequest:
    utterance_id: str
    target_text: str
    refs: tuple
    approved: frozenset  # {(evidence_id, version)} approved by the responsible therapist


@dataclass(frozen=True)
class RetrievalResult:
    status: str
    reason: str
    documents: tuple = field(default_factory=tuple)

    @property
    def citation_ids(self) -> frozenset:
        return frozenset(d.metadata["citation_id"] for d in self.documents)


_REQUEST_KEYS = {
    "utterance_id",
    "target_text",
    "assessment_source",
    "assessment",
    "approved_refs",
    "approved_evidence",
    "question",
}


def parse_request(payload: Any) -> RetrievalRequest:
    """Strictly validate a server-built request. Raises ValueError when invalid.

    Unknown keys (e.g. a client-supplied child id, role or approval flag) are rejected.
    `question` is accepted for interface convenience but never used.
    """
    if not isinstance(payload, Mapping) or set(payload) - _REQUEST_KEYS:
        raise ValueError("unexpected request shape")
    q = payload.get("question")
    if q is not None and (not isinstance(q, str) or len(q) > MAX_QUESTION_CHARS):
        raise ValueError("invalid question")
    uid = payload.get("utterance_id")
    if not isinstance(uid, str) or not _UTT.fullmatch(uid):
        raise ValueError("opaque utterance_id required")
    target = payload.get("target_text")
    if (
        not isinstance(target, str)
        or not target
        or len(target) > MAX_TARGET_CHARS
        or normalize("NFC", target) != target
    ):
        raise ValueError("NFC target_text required")
    refs_raw = payload.get("approved_refs")
    if not isinstance(refs_raw, list) or not refs_raw or len(refs_raw) > MAX_REFS:
        raise ValueError("approved_refs required")
    refs, seen = [], set()
    for r in refs_raw:
        if not isinstance(r, Mapping) or set(r) != {
            "target_char_index",
            "target_syllable",
            "problem_code",
        }:
            raise ValueError("invalid ref")
        i, syl, code = r["target_char_index"], r["target_syllable"], r["problem_code"]
        if type(i) is not int or not 0 <= i < len(target):
            raise ValueError("ref index out of range")
        if not isinstance(syl, str) or target[i] != syl or not _is_hangul(syl):
            raise ValueError("ref syllable does not match target_text")
        if not isinstance(code, str) or not _CODE.fullmatch(code):
            raise ValueError("invalid problem_code")
        if (i, code) in seen:
            raise ValueError("duplicate ref")
        seen.add((i, code))
        refs.append(SyllableRef(i, syl, code))
    refs.sort(key=lambda r: (r.target_char_index, r.problem_code))
    appr_raw = payload.get("approved_evidence")
    if not isinstance(appr_raw, list) or len(appr_raw) > 256:
        raise ValueError("approved_evidence list required")
    approved = set()
    for a in appr_raw:
        if (
            not isinstance(a, Mapping)
            or set(a) != {"evidence_id", "version"}
            or not isinstance(a["evidence_id"], str)
            or not _ID.fullmatch(a["evidence_id"])
            or not isinstance(a["version"], str)
            or not a["version"]
        ):
            raise ValueError("invalid approved_evidence entry")
        approved.add((a["evidence_id"], a["version"]))
    return RetrievalRequest(uid, target, tuple(refs), frozenset(approved))


def retrieve_evidence(
    payload: Any, store: EvidenceStore, manifest: ReleaseManifest, *, max_per_ref: int = 1
) -> RetrievalResult:
    """Structured retrieval. Never raises on bad input; returns a non-ok result instead."""
    if not isinstance(payload, Mapping):
        return RetrievalResult(INVALID_REQUEST, "payload_not_mapping")
    # Gate 1: only validated, confirmed differences may reach retrieval.
    if payload.get("assessment_source") != "validated_comparison":
        return RetrievalResult(NO_EVIDENCE, "assessment_source_not_validated")
    if payload.get("assessment") != "difference":
        return RetrievalResult(NO_EVIDENCE, "assessment_not_difference")
    try:
        req = parse_request(payload)
    except ValueError:
        return RetrievalResult(INVALID_REQUEST, "malformed_request")
    if type(max_per_ref) is not int or not 1 <= max_per_ref <= 5:
        raise ValueError("max_per_ref must be 1..5")  # programmer error, not request data
    if not req.approved or not len(manifest):
        return RetrievalResult(NO_EVIDENCE, "no_approved_or_released_evidence")

    docs: list = []
    for ref in req.refs:
        taken = 0
        for eid, ver in sorted(req.approved):  # deterministic order
            if taken >= max_per_ref:
                break
            if not manifest.enables(eid, ver):
                continue
            rec = store.get(eid, ver)
            if (
                rec is None
                or rec.citable is not True
                or ref.problem_code not in rec.problem_codes
                or (rec.syllables is not None and ref.target_syllable not in rec.syllables)
            ):
                continue
            ex = rec.excerpts[0]  # first curated excerpt only; no free-text ranking
            docs.append(
                Document(
                    page_content=ex.text,
                    metadata={
                        "schema_version": SCHEMA_VERSION,
                        "citation_id": f"{rec.evidence_id}@{rec.version}#{ex.excerpt_id}",
                        "evidence_id": rec.evidence_id,
                        "version": rec.version,
                        "excerpt_id": ex.excerpt_id,
                        "caregiver_intent": ex.caregiver_intent,
                        "citable": True,
                        "source_id": rec.source_id,
                        "utterance_id": req.utterance_id,
                        "target_char_index": ref.target_char_index,
                        "target_syllable": ref.target_syllable,
                        "problem_code": ref.problem_code,
                    },
                )
            )
            taken += 1
    if not docs:
        return RetrievalResult(NO_EVIDENCE, "no_matching_evidence")
    return RetrievalResult(OK, "matched", tuple(docs))


def filter_citations(result: RetrievalResult, cited_ids: Iterable[str]) -> list | None:
    """Return cited ids if every one belongs to the retrieved set, else None (use fixed card).

    A matching id does not prove the generated text is grounded; the contract recommends the
    model only *selects* ids and WAS renders the approved excerpt.
    """
    ids = list(cited_ids)
    allowed = result.citation_ids
    if result.status != OK or not ids or any(i not in allowed for i in ids):
        return None
    return ids


# ---------------------------------------------------------------- LangChain retriever
class ApprovedEvidenceRetriever(BaseRetriever):
    """LangChain BaseRetriever. `query` must be a JSON string of the server-built request
    (see `parse_request`). Any failure yields [] (fixed card); reasons are kept in
    `retrieve()` for server-side logs only.
    """

    model_config = ConfigDict(arbitrary_types_allowed=True)
    store: Any
    manifest: Any
    max_per_ref: int = 1

    def retrieve(self, payload: Any) -> RetrievalResult:
        return retrieve_evidence(payload, self.store, self.manifest, max_per_ref=self.max_per_ref)

    def _get_relevant_documents(
        self, query: str, *, run_manager: CallbackManagerForRetrieverRun
    ) -> list[Document]:
        try:
            payload = json.loads(query)
        except (TypeError, ValueError):
            return []
        return list(self.retrieve(payload).documents)

    async def _aget_relevant_documents(
        self, query: str, *, run_manager: AsyncCallbackManagerForRetrieverRun
    ) -> list[Document]:
        return self._get_relevant_documents(query, run_manager=run_manager)  # type: ignore[arg-type]
