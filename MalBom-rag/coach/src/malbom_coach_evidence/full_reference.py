"""Opt-in internal lookup of every 표준 발음법 article, split into official rule units.

What this is: a deterministic, source-linked clause lookup for an internal pilot. It returns official rule
units (본문 / 번호 항목 / 다만 / 붙임, one sentence each, <= 300 chars) for ONE explicitly named article,
with the official page link, the baseline (original MalBom-rag) chunk/rule ids, coverage flags and - kept in a
separate field - the team's own explanation when one exists. It never generates text, never decides whether a
word is an exception, and never answers an everyday question.

What it is not: a caregiver answer path. Free everyday questions ("국물을 궁물이라고 하는데...") have no
clause number and are abstained here exactly as the existing restricted path does.

Use conditions (inherited, enforced at load time): internal pilot only; citation and search-index right
true, retraining false, no public distribution, commentary/해설/example word lists/footnotes not reproduced,
expert review 'not_reviewed' unless a complete review record exists. No per-document or therapist approval
is required (2026-11-25 pilot decision); explicit negatives (citable:false, excluded source) still win: the
existing loader drops that source and this reference, which needs all 30 articles, then refuses to start.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import time
import unicodedata
from collections.abc import Mapping
from dataclasses import dataclass, field
from importlib import resources
from typing import Optional

from .general_search import (MAX_QUESTION_CHARS, GeneralSearchError, assert_no_child_or_media,
                             load_pilot_reference_docs)
from .pilot import NOT_REVIEWED_LABEL, REVIEW_REVIEWED

SCHEMA = "full-reference.v1"
UNITS_SCHEMA = "full-reference-units.v1"
ARTICLES = tuple(range(1, 31))
MAX_UNIT_CHARS = 300
KINDS = ("main", "numbered", "exception", "addendum", "cross_reference")
NOTICE = ("내부 비공개 파일럿 한정 · 공식 조문 단위만 인용(예시 단어 목록·해설 제외) · 재학습·공개 배포 금지 · "
          "팀 설명은 별도 표시 · 전문가 검수 전")
TEAM_SCOPE_NOTE = "팀 작성 설명 · 전문가 검수 전 · 일부 규정만 다루며 아래 모든 공식 단위를 대변하지 않음"
EXCEPTION_NOTE = ("‘다만’ 단서는 공식 문장만 보여 줍니다. 특정 낱말이 단서에 해당하는지는 이 자료로 판단하지 않습니다.")
ABSTAIN_TEXT = "공개 자료에서 이 질문에 맞는 근거를 찾지 못했습니다."
_REASONS = {"disabled": "disabled", "unsupported_question": "unsupported_question",
            "unsupported_clause": "unsupported_clause", "multiple_clauses": "multiple_clauses_unsupported"}


class FullReferenceError(GeneralSearchError):
    """Reference data is malformed, ineligible, or inconsistent with its sources (fail closed)."""


def _err(msg: str):
    raise FullReferenceError(msg)


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _packaged():
    return resources.files(__package__).joinpath("data", "full_public")


def _read(directory: Optional[str], name: str):
    if directory is None:
        return json.loads(_packaged().joinpath(name).read_text(encoding="utf-8"))
    with open(os.path.join(directory, name), encoding="utf-8") as fh:
        return json.load(fh)


@dataclass(frozen=True)
class Unit:
    unit_id: str
    kind: str
    ordinal: int
    text: str
    text_sha256: str
    coverage: str
    partial_reasons: tuple
    baseline_rule_ids: tuple
    baseline_variant: Optional[tuple]
    mentions_variant_allowance: bool
    example_count: int
    number: Optional[int] = None  # n of a "n. ..." item

    def public(self) -> dict:
        return {"unit_id": self.unit_id, "kind": self.kind, "ordinal": self.ordinal,
                "official_text": self.text, "official_text_sha256": self.text_sha256,
                "coverage": self.coverage, "partial_reasons": list(self.partial_reasons),
                "baseline_rule_ids": list(self.baseline_rule_ids),
                "baseline_variant": list(self.baseline_variant) if self.baseline_variant else None,
                "official_text_mentions_variant_allowance": self.mentions_variant_allowance,
                "official_example_count": self.example_count, "official_example_lists_reproduced": False}


@dataclass(frozen=True)
class Article:
    article: int
    doc: object
    chunk_id: str
    parent_id: str
    units: tuple
    verified: bool
    team_text: str
    team_evidence_id: str
    team_review: str
    page_sha256: str


@dataclass(frozen=True)
class FullResult:
    status: str                  # "answer" | "abstain"
    reason: str = ""
    article: Optional[Article] = None
    units: tuple = ()
    selector: str = ""
    latency_ms: float = 0.0
    extra: dict = field(default_factory=dict)

    def public(self) -> dict:
        if self.status != "answer":
            return {"schema": SCHEMA, "status": "abstain", "message": ABSTAIN_TEXT, "units": []}
        a = self.article
        d = a.doc
        exception_ids = [u.unit_id for u in a.units if u.kind == "exception"]
        out = {
            "schema": SCHEMA, "status": "answer", "selector": self.selector or "article",
            "official": {
                "institution": d.institution, "document": d.document, "authority": d.authority,
                "section": d.section, "clause_path": d.clause_path, "url": d.url, "url_anchor": d.url_anchor,
                "retrieved_at": d.retrieved_at, "official_page_sha256": a.page_sha256,
                "baseline_chunk_id": a.chunk_id, "baseline_chapter_chunk_id": a.parent_id,
                "units": [u.public() for u in self.units],
                "usage_notice": NOTICE, "rights": dict(d.rights),
            },
            "team_interpretation": None,
            "coverage": {
                "article_verified": a.verified,
                "units_total": len(a.units), "units_returned": len(self.units),
                "exception_status": "none_in_official_text" if not exception_ids else "partial",
                "exception_unit_ids": exception_ids,
                "exception_application": "unsupported",
                "example_word_lists": "not_reproduced", "commentary": "not_reproduced",
            },
            "label": NOT_REVIEWED_LABEL if d.expert_review != REVIEW_REVIEWED else "전문가 검수 완료",
        }
        if a.team_text:
            out["team_interpretation"] = {
                "text": a.team_text, "evidence_id": a.team_evidence_id, "authorship": "team_written",
                "expert_review": a.team_review, "scope_note": TEAM_SCOPE_NOTE}
        if any(u.kind == "exception" for u in self.units):
            out["coverage"]["exception_note"] = EXCEPTION_NOTE
        if self.selector and not self.units:
            out["coverage"]["selector_result"] = "none_in_official_text"
            out["coverage"]["cross_reference_note"] = "이 항의 공식 조문에 해당 하위 규정이 없습니다. 다른 항이 함께 관련될 수 있습니다."
        return out


def _load_units(directory: Optional[str], docs: dict) -> dict:
    data = _read(directory, "units.json")
    assert_no_child_or_media(data, "units")
    if not isinstance(data, Mapping) or data.get("schema") != UNITS_SCHEMA or data.get("scope") != "internal_pilot_only":
        _err("units.json: schema/scope mismatch")
    cond = data.get("use_conditions") or {}
    if (cond.get("citation_internal_pilot") is not True or cond.get("search_index_internal_pilot") is not True
            or cond.get("retraining") is not False or cond.get("public_distribution") is not False):
        _err("units.json: use conditions are not the internal-pilot conditions")
    if not re.fullmatch(r"[0-9a-f]{64}", str(data.get("official_page_sha256", ""))):
        _err("units.json: official page hash missing")
    rows = data.get("articles")
    if not isinstance(rows, list) or [r.get("article") for r in rows] != list(ARTICLES):
        _err("units.json: articles 1..30 in order required")
    out = {}
    seen_ids = set()
    for row in rows:
        n = row["article"]
        base = row.get("baseline") or {}
        if (set(base) & {"text", "search_text", "examples"}) or base.get("text_and_examples_republished") is not False:
            _err(f"제{n}항: baseline text/examples must not be republished")
        if base.get("chunk_id") != f"nikl-spr:art{n:02d}" or base.get("source_id") != "nikl-spr":
            _err(f"제{n}항: baseline chunk id not preserved")
        doc = docs.get(f"KORNORMS-PRON-{n:02d}")
        if doc is None or row.get("source_id") != doc.doc_id or doc.section != f"제{n}항":
            _err(f"제{n}항: no matching source document")
        units, aligned = [], []
        for u in row.get("official_units") or []:
            text = u.get("official_text")
            if not isinstance(text, str) or not text.strip() or len(text) > MAX_UNIT_CHARS:
                _err(f"제{n}항: unit text missing or longer than {MAX_UNIT_CHARS}")
            if _sha(text) != u.get("official_text_sha256"):
                _err(f"제{n}항: unit hash mismatch")
            if u.get("kind") not in KINDS:
                _err(f"제{n}항: unknown unit kind")
            if u.get("official_example_lists_copied") is not False:
                _err(f"제{n}항: example word lists must not be copied")
            exc = u["kind"] == "exception"
            if exc and (u.get("coverage") != "partial_exception" or not u.get("partial_reasons")):
                _err(f"제{n}항: exception units must be flagged partial with reasons")
            if not exc and u.get("coverage") != "official_text_only":
                _err(f"제{n}항: non-exception unit has unexpected coverage")
            uid = u.get("unit_id")
            rids = tuple(u.get("baseline_rule_ids") or ())
            if not isinstance(uid, str) or uid in seen_ids:
                _err(f"제{n}항: unit id missing or duplicate")
            if rids:
                if uid != "+".join(rids) or u.get("derived_id") is not None or not all(r.startswith(f"SPR-{n}") for r in rids):
                    _err(f"제{n}항: unit id does not preserve the baseline rule id")
            elif not re.fullmatch(rf"X-SPR-{n}-(?:lead|xref\d+)", uid) or u.get("derived_id") != uid:
                _err(f"제{n}항: unit without baseline id must carry a derived X- id")
            seen_ids.add(uid)
            m = re.match(r"^(\d+)\.\s", text)
            var = u.get("baseline_variant")
            units.append(Unit(uid, u["kind"], int(u["ordinal"]), text, u["official_text_sha256"], u["coverage"],
                              tuple(u.get("partial_reasons") or ()), tuple(u.get("baseline_rule_ids") or ()),
                              tuple(var) if var else None, bool(u.get("official_text_mentions_variant_allowance")),
                              int(u.get("official_example_count") or 0), int(m[1]) if m else None))
            aligned.extend(u.get("baseline_rule_ids") or ())
        if not units or [u.ordinal for u in units] != list(range(1, len(units) + 1)):
            _err(f"제{n}항: units missing or misordered")
        if aligned != base.get("rule_ids"):
            _err(f"제{n}항: baseline rule ids are not preserved in unit order")
        quote = doc.quote
        if not any(u.text == quote or re.sub(r"^1\.\s", "", u.text) == quote for u in units):
            _err(f"제{n}항: source quote is not one of the official units")
        if _sha(quote) != doc.official_text_sha256:
            _err(f"제{n}항: source quote hash mismatch")
        ver = row.get("verification") or {}
        verified = ver.get("verified") is True and all(v is True for v in (ver.get("flags") or {}).values()) and bool(ver.get("flags"))
        out[n] = (units, base, verified)
    return out, data["official_page_sha256"]


def load_full_reference(directory: Optional[str] = None, *, allow_internal_pilot: bool = False) -> dict:
    """Validate and load all 30 articles. Opt-in like every other pilot loader."""
    if allow_internal_pilot is not True:
        raise FullReferenceError("internal pilot data requires allow_internal_pilot=True")
    docs = load_pilot_reference_docs(directory, allow_internal_pilot=True) if directory is not None \
        else load_pilot_reference_docs(str(_packaged()), allow_internal_pilot=True)
    by_id = {d.doc_id: d for d in docs}
    if sorted(by_id) != [f"KORNORMS-PRON-{n:02d}" for n in ARTICLES]:
        _err("exactly the 30 articles of 표준 발음법 are required (a source was missing or ineligible)")
    units, page_sha = _load_units(directory, by_id)
    evidence = _read(directory, "evidence.json").get("evidence") or []
    team = {}
    for rec in evidence:
        sid = rec.get("source_id")
        if sid not in by_id:
            _err(f"team evidence for unknown source {sid}")
        if rec.get("citable") is False:
            continue  # an explicit negative removes the team text only
        if rec.get("authorship") != "team_written":
            _err(f"{sid}: team text must be team_written")
        text = " ".join(str(e.get("text", "")) for e in rec.get("excerpts") or []).strip()
        n = int(sid[-2:])
        for u in units[n][0]:
            if u.text in text or by_id[sid].quote in text:
                _err(f"{sid}: team text copies an official unit sentence")
        team[n] = (text, rec.get("evidence_id", ""), (rec.get("expert_review") or {}).get("status", "not_reviewed"))
    arts = {}
    for n in ARTICLES:
        us, base, verified = units[n]
        t = team.get(n, ("", "", ""))
        arts[n] = Article(n, by_id[f"KORNORMS-PRON-{n:02d}"], base["chunk_id"], base["chapter_chunk_id"], tuple(us),
                          verified, t[0], t[1], t[2], page_sha)
    return arts


# ---------------------------------------------------------------- explicit clause grammar
_N = r"(?P<n>[1-9]|[12][0-9]|30)"
_ART = r"(?:표준\s*발음법\s*)?(?:제\s*)?" + _N + r"\s*항(?:의)?"
_SEL = r"(?:\s*(?P<sel>다만|단서|예외|붙임)(?:\s*(?:조항|규정|내용))?|\s*(?P<num>[1-9])\s*번(?:\s*항목)?)?"
_ASK = (r"(?:(?:의|은|는|이|가)?\s*(?:내용|원문|조문|규정|본문)?(?:을|은|는|이|가)?\s*"
        r"(?:뭐예요|뭔가요|무엇인가요|알려\s*주세요|알려\s*줘요?|보여\s*주세요|보여\s*줘요?|알고\s*싶어요))?")
_REQUEST = re.compile(_ART + _SEL + _ASK + r"\s*[?.]?")
_ANY_ARTICLE = re.compile(r"(?:제\s*)?\d{1,3}\s*항")


class FullReference:
    def __init__(self, *, enabled: bool = False, directory: Optional[str] = None):
        self._articles = load_full_reference(directory, allow_internal_pilot=True) if enabled is True else None

    @property
    def enabled(self) -> bool:
        return self._articles is not None

    def inventory(self) -> dict:
        if self._articles is None:
            return {"enabled": False}
        arts = self._articles.values()
        return {"enabled": True, "articles": len(self._articles),
                "verified_articles": sum(1 for a in arts if a.verified),
                "units": sum(len(a.units) for a in arts),
                "exception_units": sum(1 for a in arts for u in a.units if u.kind == "exception"),
                "team_notes": sum(1 for a in arts if a.team_text)}

    def lookup(self, article, selector: str = "") -> FullResult:
        """Article lookup after the caller (or search()) matched an explicit request."""
        if self._articles is None:
            return FullResult("abstain", _REASONS["disabled"])
        if type(article) is not int or article not in self._articles:
            return FullResult("abstain", _REASONS["unsupported_clause"])
        art = self._articles[article]
        if not art.verified:
            return FullResult("abstain", "article_not_verified")
        units = art.units
        if selector == "exception":
            units = tuple(u for u in units if u.kind == "exception")
        elif selector == "addendum":
            units = tuple(u for u in units if u.kind == "addendum")
        elif selector.startswith("item:"):
            k = int(selector[5:])
            units = tuple(u for u in units if u.kind == "numbered" and u.number == k)
        elif selector:
            return FullResult("abstain", "unsupported_selector")
        return FullResult("answer", article=art, units=units, selector=selector)

    def search(self, question) -> FullResult:
        start = time.perf_counter()
        res = self._search(question)
        return FullResult(res.status, res.reason, res.article, res.units, res.selector,
                          (time.perf_counter() - start) * 1000)

    def _search(self, question) -> FullResult:
        if self._articles is None:
            return FullResult("abstain", _REASONS["disabled"])
        if type(question) is not str or not 0 < len(question) <= MAX_QUESTION_CHARS:
            return FullResult("abstain", _REASONS["unsupported_question"])
        text = unicodedata.normalize("NFC", question).strip()
        m = _REQUEST.fullmatch(text)
        if m:
            sel = ""
            if m["sel"]:
                sel = {"다만": "exception", "단서": "exception", "예외": "exception", "붙임": "addendum"}[m["sel"]]
            elif m["num"]:
                sel = f"item:{m['num']}"
            return self.lookup(int(m["n"]), sel)
        if len(_ANY_ARTICLE.findall(text)) > 1:
            return FullResult("abstain", _REASONS["multiple_clauses"])
        return FullResult("abstain", _REASONS["unsupported_question"])
