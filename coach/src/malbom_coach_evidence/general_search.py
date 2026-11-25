"""General public-reference search for the internal pilot (keyword / semantic / hybrid).

Scope. This module searches PUBLIC reference text only (official clause quotes plus the team's own
explanations; see data/pilot/sources.json). It answers a caregiver's free-text question with a
verbatim, cited reference or abstains. It never generates text.

Eligibility is by RIGHTS, not by approval. A reference is searchable when its source registry entry
says 'search_index_internal_pilot' and 'citation_internal_pilot' are true, the source is not in the
registry's exclusions, no commentary was ingested, and the team text (if any) is the team's own.
Neither a per-document release/manifest entry, a therapist approval, nor 'expert_review: reviewed'
is required (2026-11-25 09:58 private pilot decision). An explicit negative still wins:
'citable: false', a rejected review, an excluded source, or a missing right removes the document.
Expert-review status is never invented; it is carried to the answer as a label.

Child records are a separate system and are NOT reachable from here:
  * documents are built only from the public pilot files (or an explicit evaluation fixture);
  * a recursive firewall refuses any document/source/evidence field that looks like a child,
    learner, guardian, therapist, attempt, utterance, session, recording or media field, any
    media-like value (data URI, audio/image extension, bytes, long base64 blob);
  * search(question) takes one string. No id, session, attempt or approval parameters exist;
  * questions are embedded and scored but never stored, indexed or logged (only a length/digest
    helper is offered); the vector store holds public documents only.

Semantic search needs a real local multilingual embedding model. If none is installed the module
says so (SemanticUnavailable) and hybrid mode degrades to keyword with degraded=True. A
character-hash embedder is provided for tests; it is NOT semantic and is rejected for production
modes. No external text service is used: models are loaded from a local cache only.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import time
import unicodedata
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Optional
from urllib.parse import urlparse

from . import retriever as er
from .pilot import ALLOWED_HOSTS, NOT_REVIEWED_LABEL, REVIEW_REVIEWED, SourceRegistry, _check_review

SCHEMA_VERSION = "general-search.v1"
MAX_QUESTION_CHARS = 300
MAX_QUOTE_CHARS = 300
MAX_DOC_CHARS = 2000
USAGE_NOTICE = ("내부 비공개 파일럿 한정 · 공식 조항 첫 문장만 인용 · 재학습 금지 · "
                "공개 배포나 아동 기록과 무관")
FIXTURE_NOTICE = "평가용 가상 자료 — 서비스 노출·색인 금지"
ABSTAIN_TEXT = "공개 자료에서 이 질문에 맞는 근거를 찾지 못했습니다."

MODES = ("exact", "keyword", "semantic", "hybrid")


class GeneralSearchError(er.EvidenceDataError):
    """Reference data is malformed, ineligible, or touches child/media data (fail closed)."""


class SemanticUnavailable(RuntimeError):
    """No real local semantic embedding model is available."""


def _err(msg: str):
    raise GeneralSearchError(msg)


# --------------------------------------------------------------------------- child/media firewall
_FORBIDDEN_KEY = re.compile(
    r"(child|learner|guardian|parent|therapist|patient|attempt|utterance|session|recording|"
    r"audio|wav|media|transcript|pcm|blob|user_?id|"
    r"아동|아이|학습자|보호자|치료사|녹음|발화|음성|영상)", re.IGNORECASE)
_MEDIA_VALUE = re.compile(r"(data:[a-z]+/[a-z0-9.+-]+;base64|\.(wav|webm|mp3|mp4|m4a|ogg|opus|flac|"
                          r"png|jpe?g|gif|mov|avi)(\?|$|\s))", re.IGNORECASE)
_BLOB = re.compile(r"[A-Za-z0-9+/=_-]{256,}")


def assert_no_child_or_media(obj: Any, where: str = "doc", _depth: int = 0) -> None:
    """Raise GeneralSearchError if obj carries anything that looks like child records or media."""
    if _depth > 8:
        _err(f"{where}: nesting too deep")
    if isinstance(obj, (bytes, bytearray, memoryview)):
        _err(f"{where}: raw bytes are not allowed in the public index")
    if isinstance(obj, Mapping):
        for k, v in obj.items():
            if not isinstance(k, str):
                _err(f"{where}: non-string key")
            if _FORBIDDEN_KEY.search(k):
                _err(f"{where}: child/media-like field '{k}' is not allowed in the public index")
            assert_no_child_or_media(v, f"{where}.{k}", _depth + 1)
    elif isinstance(obj, (list, tuple)):
        for i, v in enumerate(obj):
            assert_no_child_or_media(v, f"{where}[{i}]", _depth + 1)
    elif isinstance(obj, str):
        if _MEDIA_VALUE.search(obj) or _BLOB.search(obj):
            _err(f"{where}: media-like value is not allowed in the public index")


# --------------------------------------------------------------------------- documents
@dataclass(frozen=True)
class RefDoc:
    doc_id: str
    institution: str
    document: str
    section: str
    clause_path: str
    url: str
    url_anchor: str
    retrieved_at: str
    authority: str
    official_text_sha256: str
    quote: str                 # verbatim official first sentence (display)
    explanation: str           # team-written text ("" if none)
    expert_review: str         # "not_reviewed" | "reviewed"
    rights: tuple              # sorted ((name, bool), ...)
    fixture: bool = False
    index_text: str = ""

    def citation(self) -> dict:
        return {
            "doc_id": self.doc_id, "institution": self.institution, "document": self.document,
            "section": self.section, "clause_path": self.clause_path, "url": self.url,
            "url_anchor": self.url_anchor, "retrieved_at": self.retrieved_at,
            "authority": self.authority, "official_text_sha256": self.official_text_sha256,
            "quote": self.quote, "explanation": self.explanation,
            "label": (NOT_REVIEWED_LABEL if self.expert_review != REVIEW_REVIEWED
                      else "전문가 검수 완료"),
            "expert_review": self.expert_review, "rights": dict(self.rights),
            "usage_notice": FIXTURE_NOTICE if self.fixture else USAGE_NOTICE,
            "fixture": self.fixture,
        }


def _norm_space(s: str) -> str:
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", s)).strip()


def _make_index_text(document: str, section: str, explanation: str, quote: str) -> str:
    text = "\n".join(p for p in (f"{document} {section}", explanation, quote) if p)
    if len(text) > MAX_DOC_CHARS:
        _err(f"{section}: index text too long")
    return text


def eligibility_problem(source: Any, evidence: Optional[Mapping]) -> Optional[str]:
    """Return why a source (+ optional team evidence record) is NOT searchable, else None.

    Deliberately does not look at release manifests, approved_evidence/therapist approval or
    expert_review == reviewed. Rights, exclusions and explicit negatives only.
    """
    if source.index_ok is not True or source.citation_ok is not True:
        return "source rights do not allow citation+search index"
    if evidence is not None:
        if evidence.get("citable") is False:
            return "record is explicitly marked citable:false"
        if evidence.get("authorship") != "team_written":
            return "team text must be team_written"
        status = (evidence.get("expert_review") or {}).get("status")
        if status not in ("not_reviewed", "reviewed"):
            return "invalid review status"
    return None


def load_pilot_reference_docs(directory: Optional[str] = None, *,
                              allow_internal_pilot: bool = False,
                              sources: str = "sources.json",
                              evidence: str = "evidence.json") -> tuple:
    """Build the general-search document set from the internal pilot files.

    Opt-in only (like pilot.load_internal_pilot). Reads sources.json (+ evidence.json for the
    team-written explanation). Does NOT read release_internal.json: membership in a per-document
    release list is not an eligibility condition here.
    """
    if allow_internal_pilot is not True:
        raise er.EvidenceDataError("internal pilot data requires allow_internal_pilot=True")

    def _load(name):
        if directory is None:
            from .pilot import _packaged_dir
            return json.loads(_packaged_dir().joinpath(name).read_text(encoding="utf-8"))
        with open(os.path.join(directory, name), encoding="utf-8") as fh:
            return json.load(fh)

    raw_sources = _load(sources)
    raw_evidence = _load(evidence)
    assert_no_child_or_media(raw_sources, "sources")
    assert_no_child_or_media(raw_evidence, "evidence")
    registry = SourceRegistry(raw_sources)
    anchors = {s.get("source_id"): s.get("url_clause_anchor") for s in raw_sources["sources"]}
    by_source: dict = {}
    for rec in (raw_evidence.get("evidence") or []):
        by_source.setdefault(rec.get("source_id"), []).append(rec)
    docs, seen = [], set()
    for sid, src in sorted(registry._sources.items()):
        if registry.get(sid) is None:  # excluded
            continue
        recs = by_source.get(sid, [])
        if len(recs) > 1:
            _err(f"{sid}: more than one team evidence record for one source")
        rec = recs[0] if recs else None
        if eligibility_problem(src, rec):
            continue  # an ineligible source simply is not indexed
        review = "not_reviewed"
        explanation = ""
        if rec is not None:
            review = _check_review(rec.get("expert_review"), sid)["status"]
            parts = []
            for ex in rec.get("excerpts") or []:
                text = ex.get("text") if isinstance(ex, Mapping) else None
                if not isinstance(text, str) or not text.strip():
                    _err(f"{sid}: invalid excerpt")
                if src.official_quote in text:
                    _err(f"{sid}: team text copies the official clause sentence")
                parts.append(_norm_space(text))
            explanation = " ".join(parts)
        anchor = anchors.get(sid) or src.url
        for u in (src.url, anchor):
            p = urlparse(u)
            if p.scheme != "https" or p.hostname not in ALLOWED_HOSTS:
                _err(f"{sid}: official https URL required")
        if not src.official_quote or len(src.official_quote) > MAX_QUOTE_CHARS:
            _err(f"{sid}: official quote missing or too long")
        if sid in seen:
            _err(f"duplicate {sid}")
        seen.add(sid)
        rights = (("citation_internal_pilot", src.citation_ok),
                  ("retraining", src.retraining_ok),
                  ("search_index_internal_pilot", src.index_ok))
        docs.append(RefDoc(
            doc_id=sid, institution=src.institution, document=src.document,
            section=src.clause_label, clause_path=src.clause_path, url=src.url, url_anchor=anchor,
            retrieved_at=src.retrieved_at, authority=src.authority,
            official_text_sha256=src.official_text_sha256, quote=src.official_quote,
            explanation=explanation, expert_review=review, rights=rights, fixture=False,
            index_text=_make_index_text(src.document, src.clause_label, explanation,
                                        src.official_quote)))
    if not docs:
        _err("no eligible public reference documents")
    return tuple(docs)


def load_fixture_docs(path: str, *, allow_fixture: bool = False) -> tuple:
    """Evaluation-only synthetic documents (no real URL). Never part of a production index."""
    if allow_fixture is not True:
        raise GeneralSearchError("fixture documents require allow_fixture=True (evaluation only)")
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    if not isinstance(data, Mapping) or data.get("schema") != "public-reference-fixture.v1":
        _err("fixture schema required")
    docs = []
    for raw in data.get("docs") or []:
        assert_no_child_or_media(raw, "fixture")
        if set(raw) != {"doc_id", "document", "section", "text"}:
            _err("fixture doc keys must be doc_id, document, section, text")
        did = er._check_id(raw["doc_id"], "doc_id")
        text = _norm_space(raw["text"])
        docs.append(RefDoc(
            doc_id=did, institution="(평가용 가상)", document=raw["document"],
            section=raw["section"], clause_path="", url=f"fixture://eval-only/{did}",
            url_anchor=f"fixture://eval-only/{did}", retrieved_at="", authority="",
            official_text_sha256="", quote=text, explanation="", expert_review="not_reviewed",
            rights=(("citation_internal_pilot", False), ("retraining", False),
                    ("search_index_internal_pilot", False)),
            fixture=True, index_text=_make_index_text(raw["document"], raw["section"], "", text)))
    if not docs:
        _err("empty fixture")
    return tuple(docs)


def _check_docs(docs: Sequence[RefDoc], *, allow_fixture: bool) -> None:
    ids = set()
    for d in docs:
        if not isinstance(d, RefDoc):
            _err("RefDoc required")
        if d.doc_id in ids:
            _err(f"duplicate doc {d.doc_id}")
        ids.add(d.doc_id)
        if d.fixture and not allow_fixture:
            _err(f"{d.doc_id}: fixture documents are not allowed in this index")
        if not d.fixture:
            if dict(d.rights).get("search_index_internal_pilot") is not True:
                _err(f"{d.doc_id}: search index right missing")
            p = urlparse(d.url)
            if p.scheme != "https" or p.hostname not in ALLOWED_HOSTS or not d.section:
                _err(f"{d.doc_id}: source URL and section are required")
        assert_no_child_or_media({"doc_id": d.doc_id, "text": d.index_text, "url": d.url}, d.doc_id)
    if not docs:
        _err("no documents")


# --------------------------------------------------------------------------- text analysis
_PUNCT = re.compile(r"[\s\u00b7\u2022,.;:!?()\[\]{}<>\"'\u2018\u2019\u201c\u201d~/\\|*_=+\-\u2013\u2014\u2026]+")
_JAMO = re.compile(r"[\u3131-\u3163]")
# Chatty question endings that carry no topic; shared by keyword and hybrid lexical scoring.
_STOP = frozenset("""나요 어요 아요 해요 가요 에요 예요 세요 인가 인지 하나 일까 까요 있나 되나 는지 은지 는데
라고 이라 거예 게요 궁금 알려 주세 싶어 알고 어떻 무엇 뭔가 뭐예 맞나 맞아 맞는 하는 해도 되는 건가 건지 있는 있다""".split())
_ALIAS = re.compile(r"(?:표준\s*발음법\s*)?제?\s*(\d{1,2})\s*항")


def normalize(s: str) -> str:
    return _PUNCT.sub(" ", unicodedata.normalize("NFC", s).lower()).strip()


def tokens(s: str) -> list:
    out = []
    for w in normalize(s).split():
        if len(w) >= 2:
            out.extend(w[i:i + 2] for i in range(len(w) - 1))
        out.extend(_JAMO.findall(w))   # compatibility jamo (ㄴ, ㅁ, ㄹ ...) are topic words here
        if len(w) == 1 and not _JAMO.fullmatch(w):
            out.append(w)
    return [t for t in out if t not in _STOP]


def exact_alias(question: str) -> Optional[str]:
    """'제18항' / '18항' / '표준 발음법 제18항' -> '제18항' (existing exact behaviour)."""
    m = _ALIAS.search(unicodedata.normalize("NFC", question))
    return f"제{int(m.group(1))}항" if m else None


class LexicalIndex:
    """Okapi BM25 over character bigrams (+ jamo). Dependency-free Korean keyword baseline."""

    def __init__(self, docs: Sequence[RefDoc], k1: float = 1.2, b: float = 0.75):
        self.k1, self.b = k1, b
        self.ids = [d.doc_id for d in docs]
        self.tf = [self._count(tokens(d.index_text)) for d in docs]
        self.len = [sum(t.values()) for t in self.tf]
        self.avg = (sum(self.len) / len(self.len)) or 1.0
        df: dict = {}
        for t in self.tf:
            for k in t:
                df[k] = df.get(k, 0) + 1
        self.df, self.n = df, len(docs)

    @staticmethod
    def _count(toks):
        c: dict = {}
        for t in toks:
            c[t] = c.get(t, 0) + 1
        return c

    def idf(self, t: str) -> float:
        d = self.df.get(t, 0)
        return math.log(1 + (self.n - d + 0.5) / (d + 0.5))

    def scores(self, question: str) -> list:
        """[(doc_id, normalized 0..1)]. Out-of-vocabulary query terms count in the denominator
        (they lower confidence), so off-topic questions score low."""
        q = sorted(set(tokens(question)))
        if not q:
            return [(i, 0.0) for i in self.ids]
        denom = sum(self.idf(t) for t in q) * (self.k1 + 1) or 1.0
        out = []
        for i, tf in enumerate(self.tf):
            s = 0.0
            for t in q:
                f = tf.get(t, 0)
                if f:
                    s += self.idf(t) * f * (self.k1 + 1) / (
                        f + self.k1 * (1 - self.b + self.b * self.len[i] / self.avg))
            out.append((self.ids[i], min(1.0, s / denom)))
        return out


# --------------------------------------------------------------------------- embeddings / stores
class HashingEmbedder:
    """Character n-gram hashing. NOT semantic: for plumbing tests only."""

    is_semantic = False
    name = "test-char-hash"

    def __init__(self, dim: int = 256):
        self.dim = dim

    def _vec(self, text: str):
        import numpy as np
        v = np.zeros(self.dim, dtype="float32")
        for t in tokens(text):
            h = int.from_bytes(hashlib.blake2b(t.encode(), digest_size=4).digest(), "little")
            v[h % self.dim] += 1.0
        n = float(np.linalg.norm(v)) or 1.0
        return v / n

    def embed_passages(self, texts):
        import numpy as np
        return np.stack([self._vec(t) for t in texts])

    def embed_queries(self, texts):
        return self.embed_passages(texts)


class FastEmbedEmbedder:
    """Local ONNX multilingual embeddings via fastembed (no torch, no network at query time).

    local_files_only=True (default) makes a missing model an immediate SemanticUnavailable
    instead of a download: fetching open model weights is a separate, explicit operator step
    (prefetch). No document or question text is ever sent anywhere.
    """

    is_semantic = True
    E5_PREFIXES = {"intfloat/multilingual-e5-large": ("query: ", "passage: ")}

    def __init__(self, model: str, *, cache_dir: Optional[str] = None,
                 local_files_only: bool = True, threads: Optional[int] = None):
        try:
            from fastembed import TextEmbedding
        except Exception as ex:  # ImportError or broken native deps
            raise SemanticUnavailable(f"fastembed is not installed: {ex!r}") from ex
        self.name = model
        self.q_prefix, self.p_prefix = self.E5_PREFIXES.get(model, ("", ""))
        try:
            self._m = TextEmbedding(model_name=model, cache_dir=cache_dir, threads=threads,
                                    local_files_only=local_files_only)
        except Exception as ex:
            raise SemanticUnavailable(f"embedding model {model!r} is not available locally: "
                                      f"{type(ex).__name__}") from ex

    @classmethod
    def prefetch(cls, model: str, *, cache_dir: Optional[str] = None) -> "FastEmbedEmbedder":
        """Operator step: download open model weights once."""
        return cls(model, cache_dir=cache_dir, local_files_only=False)

    def _embed(self, texts, prefix):
        import numpy as np
        v = np.asarray(list(self._m.embed([prefix + t for t in texts])), dtype="float32")
        n = np.linalg.norm(v, axis=1, keepdims=True)
        n[n == 0] = 1.0
        return v / n

    def embed_passages(self, texts):
        return self._embed(texts, self.p_prefix)

    def embed_queries(self, texts):
        return self._embed(texts, self.q_prefix)


class NumpyStore:
    """Exact cosine search in memory (vectors must be unit-normalized)."""

    def __init__(self):
        self._ids, self._m = [], None

    def upsert(self, ids, vectors):
        self._ids, self._m = list(ids), vectors

    def query(self, vec, k):
        import numpy as np
        sims = self._m @ vec
        order = np.argsort(-sims)[:k]
        return [(self._ids[i], float(sims[i])) for i in order]


class QdrantStore:
    """qdrant-client local mode (in-process; path=None = memory). Payload = doc_id only."""

    def __init__(self, path: Optional[str] = None, collection: str = "public_reference"):
        try:
            from qdrant_client import QdrantClient
        except Exception as ex:
            raise SemanticUnavailable(f"qdrant-client is not installed: {ex!r}") from ex
        self._c = QdrantClient(path=path) if path else QdrantClient(":memory:")
        self._name = collection
        self._ids = []

    def upsert(self, ids, vectors):
        from qdrant_client.models import Distance, PointStruct, VectorParams
        self._ids = list(ids)
        if self._c.collection_exists(self._name):
            self._c.delete_collection(self._name)
        self._c.create_collection(self._name, vectors_config=VectorParams(
            size=int(vectors.shape[1]), distance=Distance.COSINE))
        self._c.upsert(self._name, points=[
            PointStruct(id=i, vector=vectors[i].tolist(), payload={"doc_id": d})
            for i, d in enumerate(self._ids)])

    def query(self, vec, k):
        res = self._c.query_points(self._name, query=vec.tolist(), limit=k, with_payload=True)
        return [(p.payload["doc_id"], float(p.score)) for p in res.points]


# --------------------------------------------------------------------------- search
@dataclass(frozen=True)
class SearchConfig:
    """Thresholds. Defaults fail closed (abstain almost always) until tuned on a dev split per
    embedding model; see docs/coach-general-search.md and scripts/bench_general_search.py."""

    keyword_threshold: float = 0.60
    keyword_margin: float = 0.00
    semantic_threshold: float = 0.95
    semantic_margin: float = 0.00
    hybrid_weight: float = 0.5        # weight of cosine; (1-w) lexical
    hybrid_threshold: float = 0.90
    hybrid_margin: float = 0.00
    hybrid_min_lex: float = 0.10      # lexical anchor: no overlap at all => abstain
    top_k: int = 3


@dataclass(frozen=True)
class SearchResult:
    status: str                     # "answer" | "abstain"
    mode: str
    hits: tuple = ()                # of (RefDoc, scores dict)
    reason: str = ""                # logs/tests only; callers must not branch user text on it
    degraded: bool = False
    latency_ms: float = 0.0
    ranked: tuple = ()              # all top_k (doc_id, score) regardless of status (evaluation)

    def public(self) -> dict:
        """The only shape a UI/WAS should render. Fixed text when abstaining."""
        if self.status != "answer":
            return {"schema": SCHEMA_VERSION, "status": "abstain", "message": ABSTAIN_TEXT,
                    "hits": []}
        return {"schema": SCHEMA_VERSION, "status": "answer", "degraded": self.degraded,
                "hits": [{"rank": i + 1, "score": round(s["score"], 4), "citation": d.citation()}
                         for i, (d, s) in enumerate(self.hits)]}


def decide(mode: str, doc_ids: Sequence[str], alias: Optional[str], lex: Mapping,
           sem: Mapping, cfg: SearchConfig) -> tuple:
    """Pure decision rule: (ranked top_k [(doc_id, score)], answer?, threshold).

    Separated from I/O so a benchmark can tune thresholds on cached signals and still run exactly
    the code that production search runs."""
    if mode == "exact":
        scores = {i: (1.0 if i == alias else 0.0) for i in doc_ids}
        thr, margin, anchored = 1.0, 0.0, True
    elif mode == "keyword":
        scores = {i: (1.0 if i == alias else lex[i]) for i in doc_ids}
        thr, margin, anchored = cfg.keyword_threshold, cfg.keyword_margin, True
    elif mode == "semantic":
        scores = {i: sem[i] for i in doc_ids}
        thr, margin, anchored = cfg.semantic_threshold, cfg.semantic_margin, True
    else:
        w = cfg.hybrid_weight
        scores = {i: (1.0 if i == alias else w * sem[i] + (1 - w) * lex[i]) for i in doc_ids}
        thr, margin, anchored = cfg.hybrid_threshold, cfg.hybrid_margin, None
    ranked = sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))[:cfg.top_k]
    (top_id, top), second = ranked[0], (ranked[1][1] if len(ranked) > 1 else -1.0)
    if anchored is None:  # hybrid lexical anchor: some lexical overlap must exist
        anchored = top_id == alias or lex.get(top_id, 0.0) >= cfg.hybrid_min_lex
    return ranked, bool(top >= thr and (top - second) >= margin and anchored), thr


class GeneralSearch:
    def __init__(self, docs: Sequence[RefDoc], *, embedder=None, store=None,
                 config: SearchConfig = SearchConfig(), allow_fixture: bool = False):
        _check_docs(docs, allow_fixture=allow_fixture)
        self.docs = {d.doc_id: d for d in docs}
        self.config = config
        self.lex = LexicalIndex(docs)
        self._section_of: dict = {}
        for d in docs:
            self._section_of.setdefault(d.section, []).append(d.doc_id)
        self.embedder = embedder if embedder is not None and getattr(
            embedder, "is_semantic", False) else None
        self.embedder_rejected = embedder is not None and self.embedder is None
        self.store = None
        self.index_build_ms = 0.0
        if self.embedder is not None:
            t = time.perf_counter()
            vecs = self.embedder.embed_passages([d.index_text for d in docs])
            self.store = store if store is not None else NumpyStore()
            self.store.upsert([d.doc_id for d in docs], vecs)
            self.index_build_ms = (time.perf_counter() - t) * 1000

    @property
    def semantic_available(self) -> bool:
        return self.embedder is not None

    def _alias_doc(self, question: str) -> Optional[str]:
        sec = exact_alias(question)
        ids = self._section_of.get(sec or "", [])
        return ids[0] if len(ids) == 1 else None

    def _sem(self, question: str) -> dict:
        q = self.embedder.embed_queries([question])[0]
        return dict(self.store.query(q, len(self.docs)))

    @staticmethod
    def _rank(scores: Mapping) -> list:
        return sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))

    def search(self, question: str, *, mode: str = "hybrid") -> SearchResult:
        t0 = time.perf_counter()
        if mode not in MODES:
            raise ValueError(f"mode must be one of {MODES}")
        if not isinstance(question, str):
            return SearchResult("abstain", mode, reason="question_not_str")
        question = unicodedata.normalize("NFC", question).strip()
        if not question or len(question) > MAX_QUESTION_CHARS:
            return SearchResult("abstain", mode, reason="question_empty_or_too_long",
                                latency_ms=(time.perf_counter() - t0) * 1000)
        cfg, degraded = self.config, False
        if mode in ("semantic", "hybrid") and not self.semantic_available:
            if mode == "semantic":
                raise SemanticUnavailable("no real local semantic embedder configured")
            mode_eff, degraded = "keyword", True
        else:
            mode_eff = mode
        alias = self._alias_doc(question) if mode_eff in ("exact", "keyword", "hybrid") else None
        lex = dict(self.lex.scores(question)) if mode_eff in ("keyword", "hybrid") else {}
        sem = self._sem(question) if mode_eff in ("semantic", "hybrid") else {}

        ranked, ok, thr = decide(mode_eff, list(self.docs), alias, lex, sem, cfg)
        lat = (time.perf_counter() - t0) * 1000
        if not ok:
            return SearchResult("abstain", mode, reason="below_threshold", degraded=degraded,
                                latency_ms=lat, ranked=tuple(ranked))
        hits = tuple((self.docs[i], {"score": s, "lexical": lex.get(i), "semantic": sem.get(i),
                                     "alias": i == alias}) for i, s in ranked if s >= thr)[:cfg.top_k]
        return SearchResult("answer", mode, hits, "matched", degraded, lat, tuple(ranked))


def redact_for_log(question: str) -> dict:
    """The only thing that may be logged about a question: size and a short digest."""
    q = question if isinstance(question, str) else ""
    return {"chars": len(q), "sha256_8": hashlib.sha256(q.encode()).hexdigest()[:8]}


# --------------------------------------------------------------------------- CLI
def _main(argv: Optional[Sequence[str]] = None) -> int:
    import argparse
    ap = argparse.ArgumentParser(prog="malbom_coach_evidence.general_search")
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("check", help="build the public index from the pilot files and summarize")
    a = sub.add_parser("ask", help="answer one question from the public index")
    a.add_argument("question")
    a.add_argument("--mode", choices=MODES, default="hybrid")
    a.add_argument("--model", default=None, help="fastembed model id (must be cached locally)")
    a.add_argument("--cache-dir", default=None)
    for p in (c, a):
        p.add_argument("--allow-internal-pilot", action="store_true")
        p.add_argument("--pilot-dir", default=None)
    ns = ap.parse_args(argv)
    docs = load_pilot_reference_docs(ns.pilot_dir, allow_internal_pilot=ns.allow_internal_pilot)
    if ns.cmd == "check":
        print(json.dumps({"docs": [{"doc_id": d.doc_id, "section": d.section, "url": d.url_anchor,
                                    "expert_review": d.expert_review} for d in docs]},
                         ensure_ascii=False, indent=2))
        return 0
    emb = FastEmbedEmbedder(ns.model, cache_dir=ns.cache_dir) if ns.model else None
    res = GeneralSearch(docs, embedder=emb).search(ns.question, mode=ns.mode)
    print(json.dumps(res.public(), ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(_main())
