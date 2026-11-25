"""Internal-pilot source registry + loader on top of the retriever.

Links team-written explanations/examples (data/pilot/evidence.json) to the official 국립국어원
clause they explain (data/pilot/sources.json) and to an INTERNAL pilot release list
(data/pilot/release_internal.json). It never touches the public release list
(data/release/enabled.json) and never marks anything as expert-reviewed on its own.

The pilot data is only readable through an explicit call that says so:
    load_internal_pilot(allow_internal_pilot=True)      # packaged data
    load_pilot(directory)                               # explicit directory (tests / ops)
There is no default, environment variable or import-time load.

derive_gate_inputs() translates the pilot files into the (enabled, src, chunks) shapes that
MalBom-rag's own release gate (scripts/release_tools.py, scripts/evidence.py) reads, so the
pilot goes through that gate unchanged (stage "internal-test": decision + risk_acceptance).

Rights are separate switches: citation, search index, retraining. Retraining is never implied.
Fail closed: any inconsistency raises EvidenceDataError at load time.
"""
from __future__ import annotations

import json
import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from importlib import resources
from typing import Any
from urllib.parse import urlparse

from . import retriever as er

PILOT_STAGE = "internal_pilot"
ALLOWED_HOSTS = {"korean.go.kr"}
REVIEW_NOT_REVIEWED = "not_reviewed"
REVIEW_REVIEWED = "reviewed"
MAX_QUOTE_CHARS = 300  # one rule sentence only; no wholesale reproduction
NOT_REVIEWED_LABEL = "팀 작성 설명 · 전문가 검수 전"
_SHA = re.compile(r"[0-9a-f]{64}")
_RIGHTS = ("citation_internal_pilot", "search_index_internal_pilot", "retraining")


class PilotNotEnabled(er.EvidenceDataError):
    """The internal pilot data was requested without the explicit opt-in."""


def _err(msg: str):
    raise er.EvidenceDataError(msg)


def _check_review(obj: Any, what: str) -> dict:
    """not_reviewed is the default. 'reviewed' needs reviewer_id, reviewed_at and record_ref."""
    if not isinstance(obj, Mapping) or obj.get("status") not in (REVIEW_NOT_REVIEWED,
                                                                  REVIEW_REVIEWED):
        _err(f"{what}: expert_review.status must be not_reviewed|reviewed")
    if obj["status"] == REVIEW_REVIEWED:
        for key in ("reviewer_id", "reviewed_at", "record_ref"):
            if not isinstance(obj.get(key), str) or not obj[key].strip():
                _err(f"{what}: reviewed status requires {key}")
    return dict(obj)


@dataclass(frozen=True)
class OfficialSource:
    source_id: str
    institution: str
    authority: str
    document: str
    clause_label: str
    clause_path: str
    url: str
    retrieved_at: str
    official_quote: str
    official_text_sha256: str
    citation_ok: bool
    index_ok: bool
    retraining_ok: bool
    expert_review: dict
    gate: dict
    rights_basis: str = ""


class SourceRegistry:
    def __init__(self, data: Any):
        if not isinstance(data, Mapping) or data.get("schema") != "pilot-sources.v1":
            _err("pilot-sources.v1 mapping required")
        if data.get("scope") != "internal_pilot_only":
            _err("registry scope must be internal_pilot_only")
        excl = data.get("exclusions")
        if not isinstance(excl, Mapping) or not isinstance(excl.get("source_ids"), list):
            _err("exclusions.source_ids list required")
        self.excluded_ids = frozenset(excl["source_ids"])
        self.excluded_components = tuple(excl.get("components", ()))
        sources: dict = {}
        for raw in data.get("sources", []):
            s = self._parse(raw)
            if s.source_id in sources:
                _err(f"duplicate source {s.source_id}")
            sources[s.source_id] = s
        if not sources:
            _err("no sources")
        self._sources = sources

    @staticmethod
    def _parse(raw: Any) -> OfficialSource:
        if not isinstance(raw, Mapping):
            _err("source mapping required")
        sid = er._check_id(raw.get("source_id"), "source_id")
        for key in ("institution", "authority", "document", "clause_label", "clause_path",
                    "retrieved_at", "official_quote"):
            if not isinstance(raw.get(key), str) or not raw[key].strip():
                _err(f"{sid}: {key} required")
        u = urlparse(raw.get("url") or "")
        if u.scheme != "https" or u.hostname not in ALLOWED_HOSTS:
            _err(f"{sid}: official https URL on {sorted(ALLOWED_HOSTS)} required")
        if len(raw["official_quote"]) > MAX_QUOTE_CHARS:
            _err(f"{sid}: official_quote too long (limit {MAX_QUOTE_CHARS})")
        if not _SHA.fullmatch(raw.get("official_text_sha256") or ""):
            _err(f"{sid}: official_text_sha256 required")
        if raw.get("commentary_ingested") is not False:
            _err(f"{sid}: commentary_ingested must be false")
        rights = raw.get("rights")
        if (not isinstance(rights, Mapping) or set(rights) != set(_RIGHTS)
                or any(type(rights[k]) is not bool for k in _RIGHTS)):
            _err(f"{sid}: rights must hold strict booleans {_RIGHTS}")
        review = _check_review(raw.get("expert_review"), sid)
        gate = raw.get("gate")
        if (not isinstance(gate, Mapping)
                or set(gate) != {"source_id", "chunk_id", "rule_ids", "locator"}
                or not isinstance(gate["source_id"], str)
                or not re.fullmatch(r"[a-z0-9][a-z0-9-]*", gate["source_id"])
                or not isinstance(gate["chunk_id"], str)
                or not gate["chunk_id"].startswith(gate["source_id"] + ":")
                or not isinstance(gate["rule_ids"], list) or not gate["rule_ids"]
                or not all(isinstance(r, str) and re.fullmatch(r"SPR-\d{1,2}(-[A-Za-z0-9]+)?", r)
                           for r in gate["rule_ids"])
                or not isinstance(gate["locator"], Mapping)):
            _err(f"{sid}: gate block (source_id, chunk_id, rule_ids, locator) required")
        return OfficialSource(sid, raw["institution"], raw["authority"], raw["document"],
                              raw["clause_label"], raw["clause_path"], raw["url"],
                              raw["retrieved_at"], raw["official_quote"],
                              raw["official_text_sha256"], rights["citation_internal_pilot"],
                              rights["search_index_internal_pilot"], rights["retraining"], review,
                              dict(gate), str(raw.get("rights_basis") or ""))

    def get(self, source_id: str):
        s = self._sources.get(source_id)
        if s is None or source_id in self.excluded_ids:
            return None
        return s

    def __len__(self) -> int:
        return len(self._sources)


@dataclass(frozen=True)
class PilotBundle:
    store: er.EvidenceStore
    manifest: er.ReleaseManifest
    registry: SourceRegistry
    team_texts: dict  # (evidence_id, version) -> review dict
    decision: Mapping = None  # type: ignore[assignment]  # internal-test stage decision record
    chunk_of: Mapping = None  # type: ignore[assignment]  # (evidence_id, version) -> gate chunk_id
    records: tuple = ()  # validated raw curated records (with chunk_id), for the release gate bridge

    def retriever(self, **kw) -> er.ApprovedEvidenceRetriever:
        return er.ApprovedEvidenceRetriever(store=self.store, manifest=self.manifest, **kw)

    def citation_view(self, doc) -> dict:
        """Server-side display data for a retrieved Document (WAS renders this, not the model)."""
        m = doc.metadata
        src = self.registry.get(m["source_id"])
        review = self.team_texts[(m["evidence_id"], m["version"])]
        if src is None:
            _err("document without registered source")
        return {
            "citation_id": m["citation_id"],
            "text": doc.page_content,
            "institution": src.institution, "document": src.document,
            "clause": src.clause_label, "authority": src.authority, "url": src.url,
            "retrieved_at": src.retrieved_at,
            "label": ("전문가 검수 완료" if review["status"] == REVIEW_REVIEWED
                      else NOT_REVIEWED_LABEL),
            "expert_review": review["status"],
        }


def _packaged_dir():
    return resources.files(__package__).joinpath("data", "pilot")


def load_internal_pilot(*, allow_internal_pilot: bool = False) -> PilotBundle:
    """Load the packaged internal pilot. Refuses unless the caller says so explicitly."""
    if allow_internal_pilot is not True:
        raise PilotNotEnabled("internal pilot data requires allow_internal_pilot=True")
    return load_pilot(None)


def make_pilot_release_loader(*, allow_internal_pilot: bool = False):
    """Return a zero-argument callable giving a FRESH (store, manifest) per call.

    Shape expected by WAS's `load_release()` hook. Raises PilotNotEnabled immediately
    (at wiring time) when the opt-in is missing.
    """
    if allow_internal_pilot is not True:
        raise PilotNotEnabled("internal pilot data requires allow_internal_pilot=True")

    def load_release():
        b = load_pilot(None)
        return b.store, b.manifest

    return load_release


def load_pilot(directory: "str | None" = None, *, sources="sources.json",
               evidence="evidence.json", release="release_internal.json") -> PilotBundle:
    """Load and validate pilot files. directory=None reads the packaged data/pilot files."""
    def _load(name):
        if directory is None:
            text = _packaged_dir().joinpath(name).read_text(encoding="utf-8")
            return json.loads(text)
        with open(os.path.join(directory, name), encoding="utf-8") as fh:
            return json.load(fh)

    registry = SourceRegistry(_load(sources))
    ev = _load(evidence)
    recs = ev.get("evidence") if isinstance(ev, Mapping) else None
    if not isinstance(recs, list) or not recs:
        _err("evidence list required")
    team: dict = {}
    chunk_of: dict = {}
    for raw in recs:
        key = (raw.get("evidence_id"), raw.get("version"))
        sid = raw.get("source_id")
        src = registry.get(sid) if isinstance(sid, str) else None
        if src is None:
            _err(f"{key}: source_id missing, unknown or excluded")
        if raw.get("authorship") != "team_written":
            _err(f"{key}: authorship must be team_written (no copied official commentary)")
        if raw.get("citable") is True and not (src.citation_ok and src.index_ok):
            _err(f"{key}: citable but source rights do not allow citation+index")
        review = _check_review(raw.get("expert_review"), str(key))
        if review["status"] == REVIEW_REVIEWED and src.expert_review["status"] != REVIEW_REVIEWED:
            _err(f"{key}: cannot be reviewed while its source is not")
        # team text must be the team's own words: never contain the official quote verbatim
        for ex in raw.get("excerpts", []):
            if isinstance(ex, Mapping) and isinstance(ex.get("text"), str):
                if src.official_quote in ex["text"]:
                    _err(f"{key}: excerpt copies the official clause sentence")
        if raw.get("chunk_id") != src.gate["chunk_id"]:
            _err(f"{key}: chunk_id must equal its source's gate.chunk_id")
        chunk_of[key] = raw["chunk_id"]
        team[key] = review
    store = er.EvidenceStore(recs)
    rel = _load(release)
    if rel.get("public") is not False or rel.get("scope") != "internal_pilot_only":
        _err("pilot release list must be internal (public:false)")
    manifest = er.ReleaseManifest.from_mapping(rel, stages=[PILOT_STAGE])
    for eid, ver in manifest.entries:
        if ver is None or store.get(eid, ver) is None:
            _err(f"pilot release lists unknown evidence {eid}@{ver}")
    decision = rel.get("decision")
    if (not isinstance(decision, Mapping) or not decision.get("decided_at")
            or not decision.get("ref")):
        _err("pilot release list needs decision.decided_at and decision.ref")
    return PilotBundle(store, manifest, registry, team, dict(decision), chunk_of,
                       tuple(json.loads(json.dumps(r)) for r in recs))


GATE_STAGE = "internal-test"  # the existing release_tools stage that allows draft/unsettled items


def derive_gate_inputs(bundle: PilotBundle) -> dict:
    """Translate the pilot into the shapes MalBom-rag's release gate reads.

    Returns {"enabled", "src", "chunks"} in the formats of data/release/enabled.json,
    data/sources.json and data/chunks/*.jsonl (docs/metadata-schema.md). Pure data, no I/O.
    Nothing here marks a source's use conditions as settled (commercial_use stays None), so
    scripts/release_tools.py keeps these items out of stage-1/stage-2 and demands the
    internal-test decision and per-source risk_acceptance records.
    """
    src, chunks, items, acceptance = {}, [], [], {}
    for (eid, ver) in sorted(bundle.manifest.entries):
        chunk_id = bundle.chunk_of[(eid, ver)]
        os_ = bundle.registry.get(bundle.store.get(eid, ver).source_id)
        g = os_.gate
        sid = g["source_id"]
        if sid in src:
            _err(f"{sid}: two evidence records for one source")
        src[sid] = {
            "source_id": sid,
            "title": f"{os_.document} {os_.clause_label}",
            "publisher": os_.institution,
            "source_type": "norm",
            "authority": 1,
            "version": os_.authority,
            "published_at": "2017-03-28",
            "license": "페이지에서 별도 이용조건 표시를 찾지 못함(법률 판단 아님). 내부 파일럿 한정.",
            "license_checked_at": os_.retrieved_at[:10],
            "display_policy": "verbatim",
            "commercial_use": None,  # unsettled on purpose: keeps this out of stage-1/stage-2
            "scope_note": "조항 첫 문장 인용만. 해설·더 알아보기·연혁·북한 규정·공식 예시 목록은 사용하지 않음.",
            "origin_url": os_.url,
            "file_hash": os_.official_text_sha256,  # 정규화한 조항 원문의 SHA-256 (파일 해시 아님)
        }
        review = bundle.team_texts[(eid, ver)]
        chunk = {
            "chunk_id": chunk_id,
            "source_id": sid,
            "chunk_role": "rule",
            "locator": dict(g["locator"]),
            "cite_label": f"표준 발음법 {os_.clause_label}",
            "rule_ids": list(g["rule_ids"]),
            "text": os_.official_quote,
            "review_status": "reviewed" if review["status"] == REVIEW_REVIEWED else "draft",
            "schema_version": "0.3",
        }
        if review["status"] == REVIEW_REVIEWED:
            chunk["reviewed_by"] = review["reviewer_id"]
            chunk["reviewed_at"] = review["reviewed_at"]
        chunks.append(chunk)
        items.append(chunk_id)
        acceptance[sid] = {"decided_at": bundle.decision["decided_at"],
                           "basis": (os_.rights_basis or "내부 파일럿 결정")}
    enabled = {
        "schema": 1,
        GATE_STAGE: {"decision": dict(bundle.decision), "risk_acceptance": acceptance,
                     "items": items},
        "stage-1": {"items": []},
        "stage-2": {"items": []},
    }
    return {"enabled": enabled, "src": src, "chunks": chunks}