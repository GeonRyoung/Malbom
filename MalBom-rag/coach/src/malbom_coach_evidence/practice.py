"""Versioned, deterministic practice-cue catalog for the internal pilot (표준 발음법 제18·19항).

What this is
    A fixed, team-written table of *example-specific* target pronunciations ("학문 → [항문]") and
    fixed practice lines, rendered by plain string templates. No model, no ranking, no generation.
    The same request and the same catalog always give byte-identical output.

What it is not
    * Not a rule engine at runtime. A cue exists only for a word that is listed in the catalog with
      mapping status "verified". Any other word, inflected form, cross-word sequence or syllable is
      WITHHELD. Rules and pronunciations are never guessed or generalised.
    * Not a judgement. The cue says what the *target* is. It never says what the child did, why, or
      what the practice will achieve (no diagnosis, no treatment/effect claims). A lint over every
      template and every rendered line enforces this (BANNED_CLAIM_TERMS).
    * Not expert reviewed. The label stays "팀 작성 설명 · 전문가 검수 전". If a source or evidence
      record is later marked reviewed, loading this catalog fails closed until the catalog is
      re-versioned (its bindings pin the review state, the source text hash and the excerpt hash).

Gates (all must hold, otherwise the cue for that syllable is withheld)
    1. the request passes the existing evidence gate (retriever.retrieve_evidence): validated
       comparison + confirmed difference, server-approved (id, version) listed in the release
       manifest, citable strictly True, approved problem code, optional syllable restriction;
    2. the retrieved document matches a catalog binding (evidence id/version/problem code/source id/
       excerpt id) and its excerpt text still hashes to the pinned value;
    3. the Hangul run (target_text split at every non-Hangul character) that contains the approved
       syllable equals a catalog word of the same article, and the syllable's offset is one of the
       syllables that word's entry lists as changing;
    4. that entry's mapping status is "verified". Unverified entries carry no pronunciation at all.

Catalog load (fail closed, EvidenceDataError; needs allow_internal_pilot=True and a PilotBundle)
    * scope internal_pilot_only, public false, articles exactly {18, 19}, no retraining/clinical/
      generated-text/expert-review claims;
    * every binding is pinned to the bundle's source (clause, official text hash, rights, review
      state) and to the evidence record (citable, manifest, problem code, first excerpt hash);
    * every verified entry is re-derived by an independent conservative jamo cross-check
      (derive_word) and must match exactly; words the cross-check cannot cover must be unverified;
    * template placeholders, banned-claim lint, NFC/Hangul checks and the catalog digest.

derive_word is a *cross-check for catalog authors*, deliberately narrow: only syllables whose
neighbouring environment is fully covered by 제18항/제19항 (as quoted in data/pilot/sources.json) are
derived; everything else returns None. It is not a grapheme-to-phoneme converter.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import string
import sys
from collections.abc import Mapping
from dataclasses import dataclass, field
from importlib import resources
from typing import Any, Optional
from unicodedata import normalize

from . import retriever as er
from .pilot import NOT_REVIEWED_LABEL, REVIEW_NOT_REVIEWED, PilotBundle, PilotNotEnabled

CATALOG_SCHEMA = "practice-cues.v1"
CUE_SCHEMA = "practice-cue.v1"
CATALOG_SCOPE = "internal_pilot_only"
SCOPE_ARTICLES = (18, 19)
CATALOG_FILE = "practice_cues.json"

ST_OK = "ok"
ST_WITHHELD = "withheld"

# Reason codes are for server logs/tests only. PracticeResult.public() never exposes them, so a
# caller cannot probe why a cue is missing (same stance as the evidence retriever).
R_NO_BINDING = "no_catalog_binding"
R_EVIDENCE_CHANGED = "evidence_text_changed"
R_NO_CITATION = "no_approved_citation"
R_NO_EXAMPLE = "no_catalog_example"
R_UNVERIFIED = "mapping_unverified"
R_NOT_CHANGING = "syllable_not_in_example"

# Phrases that would turn a pronunciation cue into a clinical claim, a judgement of the child, or an
# effect promise. Matched as plain substrings on every template and every rendered line.
BANNED_CLAIM_TERMS = (
    "진단", "치료", "장애", "증상", "임상", "처방", "재활", "발달", "의학", "의사",
    "효과", "개선", "호전", "나아", "좋아집", "도움이 됩", "향상",
    "정상", "비정상", "이상", "문제", "오류", "잘못", "틀", "부족", "교정",
    "원인", "때문", "발음했", "대신", "반드시", "보장", "확실",
)

_ALLOWED_TOP = {"_note", "schema", "catalog_id", "catalog_version", "scope", "public",
                "scope_articles", "uses", "templates", "bindings", "examples", "changelog",
                "digest"}
_USES_FALSE = ("retraining", "clinical_claims", "generated_text", "expert_review_claimed")
_FIELDS = {"word", "word_pron", "syl", "syl_pron", "from", "to", "trigger_syl", "trigger_jamo"}
_N_PRACTICE = 3


def _err(msg: str):
    raise er.EvidenceDataError(msg)


def _is_hangul_syllable(ch: str) -> bool:
    return len(ch) == 1 and "\uac00" <= ch <= "\ud7a3"


def _nfc_hangul_word(w: Any) -> bool:
    return (isinstance(w, str) and 1 <= len(w) <= 32 and normalize("NFC", w) == w
            and all(_is_hangul_syllable(c) for c in w))


def lint_claims(text: str) -> Optional[str]:
    """Return the first banned claim term found in text, else None."""
    for term in BANNED_CLAIM_TERMS:
        if term in text:
            return term
    return None


# ------------------------------------------------------------------ jamo cross-check (narrow)
_CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
_JONG = ("", "ㄱ", "ㄲ", "ㄳ", "ㄴ", "ㄵ", "ㄶ", "ㄷ", "ㄹ", "ㄺ", "ㄻ", "ㄼ", "ㄽ", "ㄾ", "ㄿ",
         "ㅀ", "ㅁ", "ㅂ", "ㅄ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ")
# 제18항 groups exactly as quoted in sources.json. ㄼ is in the quoted list but its simplification
# (밟→[밥] vs 여덟→[여덜]) depends on the word, so the cross-check refuses it instead of guessing.
_G_K = frozenset("ㄱㄲㅋㄳㄺ")
_G_T = frozenset("ㄷㅅㅆㅈㅊㅌㅎ")
_G_P = frozenset("ㅂㅍㄿㅄ")
# Last-syllable finals that are already their own surface sound (no neutralisation to model).
_FINAL_OK = frozenset(("", "ㄱ", "ㄴ", "ㄹ", "ㅁ", "ㅇ"))


def _decompose(ch: str):
    code = ord(ch) - 0xAC00
    return code // 588, (code % 588) // 28, code % 28


def _compose(cho: str, jung: int, jong: str) -> str:
    return chr(0xAC00 + _CHO.index(cho) * 588 + jung * 28 + _JONG.index(jong))


@dataclass(frozen=True)
class Change:
    article: int
    offset: int  # syllable whose surface form changes
    position: str  # "coda" | "onset"
    jamo_from: str
    jamo_to: str
    trigger_offset: int
    trigger_jamo: str  # first sound of the next syllable (18) or the coda before it (19)


@dataclass(frozen=True)
class DerivedWord:
    pron: str
    syllables: tuple
    changes: tuple


def derive_word(word: str) -> Optional[DerivedWord]:
    """Conservative 제18항/제19항 cross-check for ONE word; None = cannot verify (withhold).

    A word is derived only if every syllable boundary is fully explained: empty coda (nothing
    happens), or coda + next onset covered by 제18항 (ㄱ/ㄷ/ㅂ groups before ㄴ·ㅁ) or 제19항 (ㅁ·ㅇ
    before ㄹ). A written ㄱ·ㅂ before ㄹ (붙임), ㄼ clusters, other clusters, ㄴ/ㄹ codas before
    other onsets, linking, tensification etc. all return None. At least one change is required.
    """
    if not _nfc_hangul_word(word):
        return None
    parts = [_decompose(c) for c in word]
    cho = [_CHO[c] for c, _, _ in parts]
    jung = [j for _, j, _ in parts]
    jong = [_JONG[t] for _, _, t in parts]
    new_cho, new_jong = list(cho), list(jong)
    changes = []
    last = len(word) - 1
    for i in range(len(word)):
        coda = jong[i]
        if i == last:
            if coda not in _FINAL_OK:
                return None
            continue
        if coda == "":
            continue
        nxt = cho[i + 1]
        if nxt in ("ㄴ", "ㅁ"):
            if coda in _G_K:
                to = "ㅇ"
            elif coda in _G_T:
                to = "ㄴ"
            elif coda in _G_P:
                to = "ㅁ"
            else:
                return None
            new_jong[i] = to
            changes.append(Change(18, i, "coda", coda, to, i + 1, nxt))
        elif nxt == "ㄹ" and coda in ("ㅁ", "ㅇ"):
            new_cho[i + 1] = "ㄴ"
            changes.append(Change(19, i + 1, "onset", "ㄹ", "ㄴ", i, coda))
        else:
            return None
    if not changes:
        return None
    syl = tuple(_compose(new_cho[i], jung[i], new_jong[i]) for i in range(len(word)))
    return DerivedWord("".join(syl), syl, tuple(changes))


# ------------------------------------------------------------------ catalog model
def catalog_digest(data: Mapping) -> str:
    """sha256 over the canonical JSON of the catalog without its own digest field."""
    body = {k: v for k, v in data.items() if k != "digest"}
    return hashlib.sha256(json.dumps(body, ensure_ascii=False, sort_keys=True,
                                     separators=(",", ":")).encode("utf-8")).hexdigest()


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class Binding:
    article: int
    evidence_id: str
    version: str
    source_id: str
    problem_code: str
    excerpt_id: str
    excerpt_sha256: str
    citation: Mapping  # frozen display data built from the bundle's registry at load time


@dataclass(frozen=True)
class CueSyllable:
    offset: int
    syllable: str
    pronunciation: str
    position: str
    jamo_from: str
    jamo_to: str
    trigger_syllable: str
    trigger_jamo: str


@dataclass(frozen=True)
class Example:
    example_id: str
    article: int
    word: str
    verified: bool
    word_pron: str = ""
    syllables: tuple = ()
    withheld_reason: str = ""


@dataclass(frozen=True)
class PracticeCue:
    utterance_id: str
    target_char_index: int
    target_syllable: str
    problem_code: str
    example_id: str
    word: str
    word_pronunciation: str
    syllable_pronunciation: str
    lines: Mapping
    citation: Mapping

    def public(self) -> dict:
        return {
            "target_char_index": self.target_char_index,
            "target_syllable": self.target_syllable,
            "problem_code": self.problem_code,
            "example_id": self.example_id,
            "word": self.word,
            "target_pronunciation": {"syllable": self.syllable_pronunciation,
                                     "word": self.word_pronunciation},
            "lines": {"target": self.lines["target"], "syllable": self.lines["syllable"],
                      "change": self.lines["change"], "practice": list(self.lines["practice"])},
            "citation": dict(self.citation),
            "label": self.citation["label"],
        }


@dataclass(frozen=True)
class PracticeResult:
    status: str
    reason: str
    catalog_version: str
    cues: tuple = ()
    withheld: tuple = field(default_factory=tuple)  # ((target_char_index, problem_code, reason), ...)

    def public(self) -> dict:
        """What WAS may forward. Withheld reasons never leave the server."""
        if self.status != ST_OK or not self.cues:
            return {"schema_version": CUE_SCHEMA, "catalog_version": self.catalog_version,
                    "status": ST_WITHHELD, "cues": []}
        return {"schema_version": CUE_SCHEMA, "catalog_version": self.catalog_version,
                "status": ST_OK, "utterance_id": self.cues[0].utterance_id,
                "cues": [c.public() for c in self.cues]}

    def to_json(self) -> str:
        return json.dumps(self.public(), ensure_ascii=False, sort_keys=True,
                          separators=(",", ":"))


def _hangul_run(text: str, idx: int):
    """(start, run) of the maximal Hangul-syllable run containing text[idx]."""
    if not 0 <= idx < len(text) or not _is_hangul_syllable(text[idx]):
        return None
    a = idx
    while a > 0 and _is_hangul_syllable(text[a - 1]):
        a -= 1
    b = idx + 1
    while b < len(text) and _is_hangul_syllable(text[b]):
        b += 1
    return a, text[a:b]


class PracticeCatalog:
    """Validated, immutable catalog. Build with load_practice_catalog."""

    def __init__(self, data: Any, bundle: PilotBundle):
        if not isinstance(data, Mapping) or set(data) - _ALLOWED_TOP:
            _err("practice catalog: unexpected shape")
        if data.get("schema") != CATALOG_SCHEMA:
            _err(f"practice catalog: schema must be {CATALOG_SCHEMA}")
        if data.get("scope") != CATALOG_SCOPE or data.get("public") is not False:
            _err("practice catalog: scope must be internal_pilot_only and public false")
        if data.get("scope_articles") != list(SCOPE_ARTICLES):
            _err("practice catalog: scope_articles must be exactly [18, 19]")
        cid, ver = data.get("catalog_id"), data.get("catalog_version")
        if not isinstance(cid, str) or not isinstance(ver, str) or not ver.strip() or len(ver) > 64:
            _err("practice catalog: catalog_id and catalog_version required")
        uses = data.get("uses")
        if (not isinstance(uses, Mapping) or set(uses) != set(_USES_FALSE)
                or any(uses[k] is not False for k in _USES_FALSE)):
            _err("practice catalog: uses must declare retraining/clinical_claims/generated_text/"
                 "expert_review_claimed as false")
        if data.get("digest") != catalog_digest(data):
            _err("practice catalog: digest mismatch")
        self.catalog_id, self.version, self.digest = cid, ver, data["digest"]
        self.templates = self._parse_templates(data.get("templates"))
        self._bindings = self._parse_bindings(data.get("bindings"), bundle)
        self._examples = self._parse_examples(data.get("examples"))
        self._lint_rendered()

    # ---- templates
    @staticmethod
    def _check_template(text: Any, what: str) -> str:
        if not isinstance(text, str) or not text.strip() or len(text) > 160 or not text.isprintable():
            _err(f"practice catalog: bad template {what}")
        if normalize("NFC", text) != text:
            _err(f"practice catalog: template {what} must be NFC")
        for _, field_name, spec, conv in string.Formatter().parse(text):
            if field_name is None:
                continue
            if field_name not in _FIELDS or spec or conv:
                _err(f"practice catalog: template {what} uses unknown field {field_name!r}")
        term = lint_claims(text)
        if term:
            _err(f"practice catalog: template {what} contains banned claim term {term!r}")
        return text

    def _parse_templates(self, raw: Any) -> dict:
        if (not isinstance(raw, Mapping) or set(raw) != {"target", "syllable", "change", "practice"}):
            _err("practice catalog: templates {target, syllable, change, practice} required")
        change = raw["change"]
        if not isinstance(change, Mapping) or set(change) != {str(a) for a in SCOPE_ARTICLES}:
            _err("practice catalog: templates.change needs one entry per article")
        practice = raw["practice"]
        if not isinstance(practice, list) or len(practice) != _N_PRACTICE:
            _err(f"practice catalog: templates.practice needs exactly {_N_PRACTICE} lines")
        return {
            "target": self._check_template(raw["target"], "target"),
            "syllable": self._check_template(raw["syllable"], "syllable"),
            "change": {a: self._check_template(change[a], f"change.{a}") for a in sorted(change)},
            "practice": tuple(self._check_template(t, f"practice[{i}]")
                              for i, t in enumerate(practice)),
        }

    # ---- bindings: pinned to the bundle's evidence record and official source
    def _parse_bindings(self, raw: Any, bundle: PilotBundle) -> dict:
        if not isinstance(raw, list) or not raw:
            _err("practice catalog: bindings required")
        out: dict = {}
        articles = set()
        for b in raw:
            keys = {"article", "clause_label", "evidence_id", "version", "source_id",
                    "problem_code", "excerpt_id", "excerpt_sha256", "official_text_sha256",
                    "review_status"}
            if not isinstance(b, Mapping) or set(b) != keys:
                _err("practice catalog: binding keys mismatch")
            art = b["article"]
            if type(art) is not int or art not in SCOPE_ARTICLES:
                _err("practice catalog: binding article outside approved scope")
            if b["clause_label"] != f"제{art}항":
                _err("practice catalog: binding clause_label disagrees with article")
            if b["review_status"] != REVIEW_NOT_REVIEWED:
                _err("practice catalog: bindings pin review_status not_reviewed; re-version the "
                     "catalog before using reviewed evidence")
            eid, v, code = b["evidence_id"], b["version"], b["problem_code"]
            key = (eid, v, code)
            if key in out or art in articles:
                _err("practice catalog: duplicate binding")
            rec = bundle.store.get(eid, v)
            if rec is None or not bundle.manifest.enables(eid, v):
                _err(f"practice catalog: {eid}@{v} not in the pilot release")
            if rec.citable is not True or code not in rec.problem_codes:
                _err(f"practice catalog: {eid}@{v} not citable for {code}")
            if rec.source_id != b["source_id"]:
                _err(f"practice catalog: {eid}@{v} source mismatch")
            ex = rec.excerpts[0]  # the retriever only ever returns the first excerpt
            if ex.excerpt_id != b["excerpt_id"] or _sha(ex.text) != b["excerpt_sha256"]:
                _err(f"practice catalog: {eid}@{v} excerpt pin mismatch")
            src = bundle.registry.get(b["source_id"])
            if src is None:
                _err(f"practice catalog: source {b['source_id']} unknown or excluded")
            if (src.clause_label != b["clause_label"]
                    or src.official_text_sha256 != b["official_text_sha256"]):
                _err(f"practice catalog: source {src.source_id} pin mismatch")
            if not (src.citation_ok is True and src.index_ok is True) or src.retraining_ok is not False:
                _err(f"practice catalog: source {src.source_id} rights do not allow this use")
            review = bundle.team_texts[(eid, v)]["status"]
            if (review != REVIEW_NOT_REVIEWED or src.expert_review.get("status") != REVIEW_NOT_REVIEWED):
                _err(f"practice catalog: {eid}@{v} review state changed; re-version the catalog")
            citation = {
                "citation_id": f"{eid}@{v}#{ex.excerpt_id}",
                "evidence_id": eid, "version": v, "excerpt_id": ex.excerpt_id,
                "source_id": src.source_id, "institution": src.institution,
                "document": src.document, "clause": src.clause_label, "authority": src.authority,
                "url": src.url, "retrieved_at": src.retrieved_at,
                "official_text_sha256": src.official_text_sha256,
                "excerpt": ex.text, "expert_review": REVIEW_NOT_REVIEWED,
                "label": NOT_REVIEWED_LABEL, "scope": CATALOG_SCOPE,
            }
            out[key] = Binding(art, eid, v, src.source_id, code, ex.excerpt_id, b["excerpt_sha256"],
                               citation)
            articles.add(art)
        if articles != set(SCOPE_ARTICLES):
            _err("practice catalog: bindings must cover exactly articles 18 and 19")
        return out

    # ---- examples
    def _parse_examples(self, raw: Any) -> dict:
        if not isinstance(raw, list) or not raw:
            _err("practice catalog: examples required")
        out: dict = {}
        ids, words = set(), set()
        for e in raw:
            if not isinstance(e, Mapping):
                _err("practice catalog: example mapping required")
            eid, art, word = e.get("example_id"), e.get("article"), e.get("word")
            if not isinstance(eid, str) or not eid or eid in ids:
                _err("practice catalog: example_id required and unique")
            if type(art) is not int or art not in SCOPE_ARTICLES:
                _err(f"{eid}: article outside approved scope")
            if not _nfc_hangul_word(word) or word in words:
                _err(f"{eid}: word must be a unique NFC Hangul word")
            ids.add(eid)
            words.add(word)
            mapping = e.get("mapping")
            status = mapping.get("status") if isinstance(mapping, Mapping) else None
            if status == "unverified":
                if (set(e) != {"example_id", "article", "word", "mapping"}
                        or set(mapping) != {"status", "reason"}
                        or not isinstance(mapping["reason"], str) or not mapping["reason"]):
                    _err(f"{eid}: unverified entries carry only a reason and no pronunciation")
                if derive_word(word) is not None:
                    _err(f"{eid}: marked unverified but the cross-check covers it; verify or remove")
                out[(art, word)] = Example(eid, art, word, False, withheld_reason=mapping["reason"])
                continue
            if status != "verified":
                _err(f"{eid}: mapping.status must be verified|unverified")
            out[(art, word)] = self._parse_verified(e, eid, art, word)
        return out

    def _parse_verified(self, e: Mapping, eid: str, art: int, word: str) -> Example:
        if set(e) != {"example_id", "article", "word", "word_pronunciation", "syllables", "mapping"}:
            _err(f"{eid}: verified entry keys mismatch")
        m = e["mapping"]
        if (set(m) != {"status", "method", "checked_by", "checked_at", "expert_review"}
                or m["expert_review"] != {"status": REVIEW_NOT_REVIEWED}
                or not all(isinstance(m[k], str) and m[k] for k in ("method", "checked_by", "checked_at"))):
            _err(f"{eid}: mapping record incomplete (expert_review must be not_reviewed)")
        d = derive_word(word)
        if d is None:
            _err(f"{eid}: the jamo cross-check cannot verify this word; mark it unverified")
        if e["word_pronunciation"] != d.pron or not _nfc_hangul_word(e["word_pronunciation"]):
            _err(f"{eid}: word_pronunciation disagrees with the cross-check")
        if any(c.article != art for c in d.changes):
            _err(f"{eid}: word also changes under another article; not a single-article example")
        sy = e["syllables"]
        if not isinstance(sy, list) or len(sy) != len(d.changes):
            _err(f"{eid}: syllables must list exactly the changing syllables")
        parsed = []
        for entry, ch in zip(sy, d.changes):
            want = {"offset", "syllable", "pronunciation", "change"}
            if not isinstance(entry, Mapping) or set(entry) != want:
                _err(f"{eid}: syllable entry keys mismatch")
            c = entry["change"]
            trig = c.get("trigger") if isinstance(c, Mapping) else None
            if (not isinstance(c, Mapping) or set(c) != {"position", "from", "to", "trigger"}
                    or not isinstance(trig, Mapping) or set(trig) != {"offset", "syllable", "jamo"}):
                _err(f"{eid}: change record mismatch")
            ok = (entry["offset"] == ch.offset and entry["syllable"] == word[ch.offset]
                  and entry["pronunciation"] == d.syllables[ch.offset]
                  and c["position"] == ch.position and c["from"] == ch.jamo_from
                  and c["to"] == ch.jamo_to and trig["offset"] == ch.trigger_offset
                  and trig["syllable"] == word[ch.trigger_offset] and trig["jamo"] == ch.trigger_jamo)
            if not ok:
                _err(f"{eid}: syllable mapping disagrees with the cross-check at offset {ch.offset}")
            parsed.append(CueSyllable(ch.offset, word[ch.offset], d.syllables[ch.offset], ch.position,
                                      ch.jamo_from, ch.jamo_to, word[ch.trigger_offset],
                                      ch.trigger_jamo))
        return Example(eid, art, word, True, d.pron, tuple(parsed))

    # ---- rendering
    def _lines(self, ex: Example, syl: CueSyllable) -> dict:
        v = {"word": ex.word, "word_pron": ex.word_pron, "syl": syl.syllable,
             "syl_pron": syl.pronunciation, "from": syl.jamo_from, "to": syl.jamo_to,
             "trigger_syl": syl.trigger_syllable, "trigger_jamo": syl.trigger_jamo}
        t = self.templates
        return {"target": t["target"].format(**v), "syllable": t["syllable"].format(**v),
                "change": t["change"][str(ex.article)].format(**v),
                "practice": tuple(p.format(**v) for p in t["practice"])}

    def _lint_rendered(self) -> None:
        for ex in self._examples.values():
            for syl in ex.syllables:
                lines = self._lines(ex, syl)
                for text in (lines["target"], lines["syllable"], lines["change"], *lines["practice"]):
                    term = lint_claims(text)
                    if term or not text.isprintable() or normalize("NFC", text) != text:
                        _err(f"{ex.example_id}: rendered line fails lint ({term!r})")

    # ---- introspection (tests / ops)
    @property
    def verified_examples(self) -> tuple:
        return tuple(sorted((e for e in self._examples.values() if e.verified),
                            key=lambda e: e.example_id))

    @property
    def unverified_examples(self) -> tuple:
        return tuple(sorted((e for e in self._examples.values() if not e.verified),
                            key=lambda e: e.example_id))

    def binding_for(self, evidence_id: str, version: str, problem_code: str) -> Optional[Binding]:
        return self._bindings.get((evidence_id, version, problem_code))

    # ---- request -> cues
    def cues(self, payload: Any, store: er.EvidenceStore, manifest: er.ReleaseManifest) -> PracticeResult:
        """Server-built request (same shape as retrieve_evidence) -> fixed cues or withheld.

        store and manifest must be a FRESH pair from the release loader (pilot bundle or a
        coach-release snapshot loaded with allow_internal_pilot=True). Never raises on request data.
        """
        ver = self.version
        res = er.retrieve_evidence(payload, store, manifest)
        if res.status != er.OK:
            return PracticeResult(ST_WITHHELD, res.reason, ver)
        req = er.parse_request(payload)  # already validated by the gate above
        docs = {(d.metadata["target_char_index"], d.metadata["problem_code"]): d
                for d in res.documents}
        cues, withheld = [], []
        for ref in req.refs:
            outcome = self._one(req, ref, docs.get((ref.target_char_index, ref.problem_code)))
            if isinstance(outcome, PracticeCue):
                cues.append(outcome)
            else:
                withheld.append((ref.target_char_index, ref.problem_code, outcome))
        if not cues:
            return PracticeResult(ST_WITHHELD, "no_cue_available", ver, (), tuple(withheld))
        return PracticeResult(ST_OK, "matched", ver, tuple(cues), tuple(withheld))

    def _one(self, req, ref, doc):
        if doc is None:
            return R_NO_CITATION
        m = doc.metadata
        bind = self.binding_for(m["evidence_id"], m["version"], ref.problem_code)
        if (bind is None or m["source_id"] != bind.source_id
                or m["excerpt_id"] != bind.excerpt_id):
            return R_NO_BINDING
        if _sha(doc.page_content) != bind.excerpt_sha256:
            return R_EVIDENCE_CHANGED
        run = _hangul_run(req.target_text, ref.target_char_index)
        if run is None:
            return R_NO_EXAMPLE
        start, word = run
        ex = self._examples.get((bind.article, word))
        if ex is None:
            return R_NO_EXAMPLE
        if not ex.verified:
            return R_UNVERIFIED
        offset = ref.target_char_index - start
        syl = next((s for s in ex.syllables if s.offset == offset), None)
        if syl is None or syl.syllable != ref.target_syllable:
            return R_NOT_CHANGING
        return PracticeCue(req.utterance_id, ref.target_char_index, ref.target_syllable,
                           ref.problem_code, ex.example_id, ex.word, ex.word_pron, syl.pronunciation,
                           self._lines(ex, syl), bind.citation)


# ------------------------------------------------------------------ loading
def _read_catalog(directory: Optional[str], filename: str) -> Any:
    if directory is None:
        text = resources.files(__package__).joinpath("data", "pilot", filename).read_text(
            encoding="utf-8")
        return json.loads(text)
    with open(f"{directory}/{filename}", encoding="utf-8") as fh:
        return json.load(fh)


def load_practice_catalog(bundle: PilotBundle, *, allow_internal_pilot: bool = False,
                          directory: Optional[str] = None,
                          filename: str = CATALOG_FILE) -> PracticeCatalog:
    """Load and validate the catalog against an already-loaded pilot bundle.

    Needs the same explicit opt-in as the pilot data itself; there is no default or environment
    switch. Every inconsistency raises EvidenceDataError (callers show only the fixed card).
    """
    if allow_internal_pilot is not True:
        raise PilotNotEnabled("practice cues need allow_internal_pilot=True")
    if not isinstance(bundle, PilotBundle):
        raise er.EvidenceDataError("a PilotBundle is required to pin the catalog")
    return PracticeCatalog(_read_catalog(directory, filename), bundle)


# ------------------------------------------------------------------ small CLI (ops / tests)
def _cli(argv=None) -> int:
    from .pilot import load_internal_pilot
    p = argparse.ArgumentParser(prog="python -m malbom_coach_evidence.practice")
    sub = p.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("check", help="validate the packaged catalog against the packaged pilot data")
    c.add_argument("--allow-internal-pilot", action="store_true")
    d = sub.add_parser("digest", help="print (or --write) the digest of a catalog file")
    d.add_argument("file")
    d.add_argument("--write", action="store_true")
    r = sub.add_parser("run", help="render public cue output for fixture cases (canonical JSON)")
    r.add_argument("--allow-internal-pilot", action="store_true")
    r.add_argument("--cases", required=True)
    a = p.parse_args(argv)
    try:
        if a.cmd == "digest":
            with open(a.file, encoding="utf-8") as fh:
                data = json.load(fh)
            dg = catalog_digest(data)
            if a.write:
                data["digest"] = dg
                with open(a.file, "w", encoding="utf-8") as fh:
                    json.dump(data, fh, ensure_ascii=False, indent=2)
                    fh.write("\n")
            print(dg)
            return 0
        bundle = load_internal_pilot(allow_internal_pilot=a.allow_internal_pilot)
        cat = load_practice_catalog(bundle, allow_internal_pilot=a.allow_internal_pilot)
        if a.cmd == "check":
            print(json.dumps({"catalog_version": cat.version, "digest": cat.digest,
                              "verified": len(cat.verified_examples),
                              "unverified": len(cat.unverified_examples)}, sort_keys=True))
            return 0
        with open(a.cases, encoding="utf-8") as fh:
            cases = json.load(fh)["cases"]
        out = {}
        for case in cases:
            out[case["case_id"]] = json.loads(cat.cues(case["request"], bundle.store,
                                                       bundle.manifest).to_json())
        print(json.dumps(out, ensure_ascii=False, sort_keys=True, separators=(",", ":")))
        return 0
    except (er.EvidenceDataError, OSError, ValueError, KeyError) as exc:
        print(f"error: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":  # pragma: no cover
    sys.exit(_cli())
