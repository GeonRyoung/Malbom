"""Tests for general public-reference search (keyword / semantic / hybrid).

Run via ../run-tests.sh. Needs only langchain-core for the package import; tests that use vectors
need numpy (skipped otherwise); the real-model test needs MALBOM_GS_MODEL + MALBOM_GS_CACHE.
Everything is synthetic/public; there is no child data anywhere in this file.
"""
import ast
import copy
import inspect
import json
import os
import shutil
import tempfile
import unittest

from malbom_coach_evidence import general_search as gs
from malbom_coach_evidence import pilot as pilot_mod

try:
    import numpy as np
except Exception:  # pragma: no cover
    np = None

HERE = os.path.dirname(os.path.abspath(__file__))
FIX = os.path.join(HERE, "fixtures", "coach")
PILOT_DIR = os.path.join(HERE, "..", "coach", "src", "malbom_coach_evidence", "data", "pilot")


def _read(name):
    with open(os.path.join(PILOT_DIR, name), encoding="utf-8") as fh:
        return json.load(fh)


class TmpPilot:
    """A writable copy of sources.json + evidence.json ONLY (no release list, no approvals)."""

    def __enter__(self):
        self.d = tempfile.mkdtemp(prefix="gs-pilot-")
        self.sources, self.evidence = _read("sources.json"), _read("evidence.json")
        return self

    def write(self):
        for n, o in (("sources.json", self.sources), ("evidence.json", self.evidence)):
            with open(os.path.join(self.d, n), "w", encoding="utf-8") as fh:
                json.dump(o, fh, ensure_ascii=False)
        return self.d

    def __exit__(self, *a):
        shutil.rmtree(self.d, ignore_errors=True)


def real_docs():
    return gs.load_pilot_reference_docs(None, allow_internal_pilot=True)


class Topic3Embedder:
    """Deterministic stand-in that CLAIMS to be semantic: topic vectors for plumbing tests only."""

    is_semantic = True
    name = "stub-topics"
    TOPICS = (("콩쥐", "ㅁ", "ㄴ", "항문", "밥물", "받침"), ("ㄹ", "정리", "종로", "심리"),
              ("날씨", "병원", "예약"))

    def _v(self, t):
        v = [sum(1.0 for w in topic if w in t) for topic in self.TOPICS] + [0.05]
        n = sum(x * x for x in v) ** 0.5
        return [x / n for x in v]

    def embed_passages(self, texts):
        return np.asarray([self._v(t) for t in texts], dtype="float32")

    embed_queries = embed_passages


class Eligibility(unittest.TestCase):
    def test_requires_explicit_opt_in(self):
        with self.assertRaises(Exception):
            gs.load_pilot_reference_docs(None)
        with self.assertRaises(Exception):
            gs.load_pilot_reference_docs(None, allow_internal_pilot=False)

    def test_builds_without_release_list_approvals_or_review(self):
        with TmpPilot() as t:
            d = t.write()
            self.assertEqual(sorted(os.listdir(d)), ["evidence.json", "sources.json"])
            # no release_internal.json, no approved_evidence, nothing reviewed
            docs = gs.load_pilot_reference_docs(d, allow_internal_pilot=True)
        self.assertEqual([x.doc_id for x in docs], ["KORNORMS-PRON-18", "KORNORMS-PRON-19"])
        for x in docs:
            self.assertEqual(x.expert_review, "not_reviewed")  # not required, not invented
            self.assertIn("검수 전", x.citation()["label"])

    def test_source_and_rights_preserved_in_citation(self):
        src = {s["source_id"]: s for s in _read("sources.json")["sources"]}
        for d in real_docs():
            c, s = d.citation(), src[d.doc_id]
            self.assertEqual(c["url"], s["url"])
            self.assertEqual(c["url_anchor"], s["url_clause_anchor"])
            self.assertEqual(c["section"], s["clause_label"])
            self.assertEqual(c["clause_path"], s["clause_path"])
            self.assertEqual(c["quote"], s["official_quote"])
            self.assertEqual(c["official_text_sha256"], s["official_text_sha256"])
            self.assertEqual(c["rights"], s["rights"])
            self.assertIs(c["rights"]["retraining"], False)
            self.assertIn("재학습 금지", c["usage_notice"])
            self.assertFalse(c["fixture"])
            self.assertTrue(c["url_anchor"].startswith("https://korean.go.kr/"))

    def test_missing_index_right_removes_document(self):
        with TmpPilot() as t:
            t.sources["sources"][0]["rights"]["search_index_internal_pilot"] = False
            docs = gs.load_pilot_reference_docs(t.write(), allow_internal_pilot=True)
        self.assertEqual([x.doc_id for x in docs], ["KORNORMS-PRON-19"])

    def test_missing_citation_right_removes_document(self):
        with TmpPilot() as t:
            t.sources["sources"][1]["rights"]["citation_internal_pilot"] = False
            docs = gs.load_pilot_reference_docs(t.write(), allow_internal_pilot=True)
        self.assertEqual([x.doc_id for x in docs], ["KORNORMS-PRON-18"])

    def test_explicit_negatives_win_over_rights(self):
        with TmpPilot() as t:
            t.evidence["evidence"][0]["citable"] = False
            docs = gs.load_pilot_reference_docs(t.write(), allow_internal_pilot=True)
        self.assertEqual([x.doc_id for x in docs], ["KORNORMS-PRON-19"])
        with TmpPilot() as t:
            t.sources["exclusions"]["source_ids"] = ["KORNORMS-PRON-19"]
            docs = gs.load_pilot_reference_docs(t.write(), allow_internal_pilot=True)
        self.assertEqual([x.doc_id for x in docs], ["KORNORMS-PRON-18"])

    def test_nothing_eligible_fails_closed(self):
        with TmpPilot() as t:
            for s in t.sources["sources"]:
                s["rights"]["search_index_internal_pilot"] = False
            with self.assertRaises(gs.GeneralSearchError):
                gs.load_pilot_reference_docs(t.write(), allow_internal_pilot=True)

    def test_copied_official_sentence_in_team_text_is_rejected(self):
        with TmpPilot() as t:
            q = t.sources["sources"][0]["official_quote"]
            t.evidence["evidence"][0]["excerpts"][0]["text"] += " " + q
            with self.assertRaises(gs.GeneralSearchError):
                gs.load_pilot_reference_docs(t.write(), allow_internal_pilot=True)

    def test_non_official_url_rejected(self):
        with TmpPilot() as t:
            t.sources["sources"][0]["url_clause_anchor"] = "https://example.com/x"
            with self.assertRaises(er_error()):
                gs.load_pilot_reference_docs(t.write(), allow_internal_pilot=True)

    def test_does_not_import_release_or_approval_inputs(self):
        fn = ast.parse(inspect.getsource(gs.load_pilot_reference_docs)).body[0]
        fn.body = fn.body[1:]  # drop the docstring (it names what is deliberately NOT read)
        names = {n.id for n in ast.walk(fn) if isinstance(n, ast.Name)}
        attrs = {n.attr for n in ast.walk(fn) if isinstance(n, ast.Attribute)}
        strings = {n.value for n in ast.walk(fn) if isinstance(n, ast.Constant) and isinstance(n.value, str)}
        self.assertFalse([s for s in strings if "release" in s or "approved" in s or "manifest" in s])
        self.assertFalse({"ReleaseManifest", "approved", "manifest", "load_pilot"} & (names | attrs))


def er_error():
    from malbom_coach_evidence.retriever import EvidenceDataError
    return EvidenceDataError


class ChildAndMediaSeparation(unittest.TestCase):
    def test_firewall_rejects_child_like_keys(self):
        for key in ("child_id", "learnerId", "utterance_id", "attempt_id", "session", "recording",
                    "therapist_note", "guardian", "audio_path", "wav", "transcript", "아동", "녹음"):
            with self.assertRaises(gs.GeneralSearchError, msg=key):
                gs.assert_no_child_or_media({"ok": {"nested": [{key: "x"}]}})

    def test_firewall_rejects_media_values(self):
        for v in (b"RIFF....", bytearray(b"x"), "data:audio/wav;base64,AAAA", "x/rec.wav",
                  "https://h/a.webm?x=1", "A" * 300, "pic.PNG "):
            with self.assertRaises(gs.GeneralSearchError, msg=repr(v)[:30]):
                gs.assert_no_child_or_media({"text": v})

    def test_firewall_accepts_pilot_files(self):
        gs.assert_no_child_or_media(_read("sources.json"))
        gs.assert_no_child_or_media(_read("evidence.json"))

    def test_loader_rejects_child_field_inside_pilot_files(self):
        with TmpPilot() as t:
            t.evidence["evidence"][0]["utterance_id"] = "u1"
            with self.assertRaises(gs.GeneralSearchError):
                gs.load_pilot_reference_docs(t.write(), allow_internal_pilot=True)
        with TmpPilot() as t:
            t.sources["sources"][0]["rights_basis"] += " data:audio/wav;base64,AAAA"
            with self.assertRaises(gs.GeneralSearchError):
                gs.load_pilot_reference_docs(t.write(), allow_internal_pilot=True)

    def test_fixture_rejects_extra_fields(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "f.json")
            with open(p, "w") as fh:
                json.dump({"schema": "public-reference-fixture.v1", "docs": [
                    {"doc_id": "FX-1", "document": "d", "section": "제1항", "text": "t",
                     "child_id": "c"}]}, fh)
            with self.assertRaises(gs.GeneralSearchError):
                gs.load_fixture_docs(p, allow_fixture=True)

    def test_search_takes_only_a_question(self):
        sig = inspect.signature(gs.GeneralSearch.search)
        self.assertEqual(list(sig.parameters), ["self", "question", "mode"])
        s = gs.GeneralSearch(real_docs())
        for kw in ("child_id", "learner_id", "session_id", "attempt_id", "approved_refs"):
            with self.assertRaises(TypeError):
                s.search("제18항", **{kw: "x"})

    def test_questions_are_never_stored(self):
        s = gs.GeneralSearch(real_docs())
        before = (list(s.lex.ids), dict(s.lex.df), len(s.docs))
        q = "우리 민수가 학문을 [학문]이라고 읽어요 제18항"
        for m in ("exact", "keyword"):
            s.search(q, mode=m)
        self.assertEqual(before, (list(s.lex.ids), dict(s.lex.df), len(s.docs)))
        blob = json.dumps(gs.redact_for_log(q))
        self.assertNotIn("민수", blob)
        self.assertEqual(set(gs.redact_for_log(q)), {"chars", "sha256_8"})
        self.assertNotIn("민수", repr(vars(s)))

    def test_public_result_has_no_child_or_raw_fields(self):
        r = gs.GeneralSearch(real_docs()).search("제18항이 뭐예요?", mode="keyword").public()
        gs.assert_no_child_or_media(r)
        self.assertEqual(set(r), {"schema", "status", "degraded", "hits"})

    def test_module_has_no_was_or_network_imports(self):
        tree = ast.parse(inspect.getsource(gs))
        mods = set()
        for n in ast.walk(tree):
            if isinstance(n, ast.Import):
                mods |= {a.name.split(".")[0] for a in n.names}
            elif isinstance(n, ast.ImportFrom):
                mods.add(("." * n.level) + (n.module or "").split(".")[0])
        self.assertFalse({"app", "requests", "httpx", "urllib3", "socket", "sqlalchemy",
                          "openai", "anthropic"} & mods, mods)
        self.assertTrue(mods <= {"__future__", "hashlib", "json", "math", "os", "re", "time",
                                 "unicodedata", "collections", "dataclasses", "typing", "urllib",
                                 ".", ".retriever", ".pilot", "numpy", "fastembed",
                                 "qdrant_client", "argparse"} | {".", ""}, mods)


class FixtureGuard(unittest.TestCase):
    def test_fixture_requires_flag_everywhere(self):
        with self.assertRaises(gs.GeneralSearchError):
            gs.load_fixture_docs(os.path.join(FIX, "general_fixture_docs.json"))
        fx = gs.load_fixture_docs(os.path.join(FIX, "general_fixture_docs.json"), allow_fixture=True)
        self.assertEqual(len(fx), 8)
        with self.assertRaises(gs.GeneralSearchError):
            gs.GeneralSearch(real_docs() + fx)
        s = gs.GeneralSearch(real_docs() + fx, allow_fixture=True)
        c = s.docs["FX-PRON-17"].citation()
        self.assertTrue(c["fixture"])
        self.assertTrue(c["url"].startswith("fixture://"))
        self.assertIn("서비스 노출", c["usage_notice"])

    def test_fixture_is_not_packaged_data(self):
        self.assertFalse(os.path.exists(os.path.join(PILOT_DIR, "general_fixture_docs.json")))


class KeywordAndExact(unittest.TestCase):
    def setUp(self):
        self.s = gs.GeneralSearch(real_docs())

    def test_exact_alias_variants(self):
        for q, want in (("제18항", "KORNORMS-PRON-18"), ("18항 알려줘", "KORNORMS-PRON-18"),
                        ("표준 발음법 제19항이 뭐예요", "KORNORMS-PRON-19"),
                        ("표준발음법 19 항", "KORNORMS-PRON-19")):
            r = self.s.search(q, mode="exact")
            self.assertEqual(r.status, "answer", q)
            self.assertEqual(r.hits[0][0].doc_id, want)

    def test_exact_abstains_on_paraphrase_and_unknown_clause(self):
        for q in ("국물을 왜 궁물이라고 읽나요?", "제20항이 뭐예요", "병원 예약"):
            self.assertEqual(self.s.search(q, mode="exact").status, "abstain", q)

    def test_default_config_fails_closed_for_keyword(self):
        self.assertEqual(self.s.search("받침 ㅁ 앞에서 ㄱ 소리가 바뀌나요?", mode="keyword").status,
                         "abstain")

    def test_keyword_with_configured_threshold(self):
        s = gs.GeneralSearch(real_docs(), config=gs.SearchConfig(keyword_threshold=0.15))
        r = s.search("받침 ㄱ 뒤에 ㅁ이 오면 [ㅇ]으로 발음하나요", mode="keyword")
        self.assertEqual(r.status, "answer")
        self.assertEqual(r.hits[0][0].doc_id, "KORNORMS-PRON-18")
        self.assertEqual(s.search("오늘 날씨 어때요", mode="keyword").status, "abstain")

    def test_abstain_public_shape_is_fixed(self):
        a = self.s.search("오늘 날씨", mode="keyword").public()
        b = self.s.search("", mode="keyword").public()
        c = self.s.search("x" * 1000, mode="keyword").public()
        self.assertEqual(a, b)
        self.assertEqual(a, c)
        self.assertEqual(a["hits"], [])

    def test_tokens_and_alias(self):
        self.assertEqual(gs.exact_alias("제 7 항"), "제7항")
        self.assertIsNone(gs.exact_alias("항문"))
        self.assertIn("ㅁ", gs.tokens("받침 ㅁ이"))
        self.assertNotIn("나요", gs.tokens("되나요"))

    def test_bad_mode_and_types(self):
        with self.assertRaises(ValueError):
            self.s.search("x", mode="magic")
        self.assertEqual(self.s.search(None, mode="keyword").status, "abstain")


class SemanticAvailability(unittest.TestCase):
    def test_semantic_mode_without_embedder_raises(self):
        with self.assertRaises(gs.SemanticUnavailable):
            gs.GeneralSearch(real_docs()).search("국물", mode="semantic")

    def test_hybrid_degrades_to_keyword_and_says_so(self):
        s = gs.GeneralSearch(real_docs(), config=gs.SearchConfig(keyword_threshold=0.15))
        r = s.search("제18항", mode="hybrid")
        self.assertTrue(r.degraded)
        self.assertEqual(r.status, "answer")
        self.assertTrue(r.public()["degraded"])

    @unittest.skipIf(np is None, "numpy missing")
    def test_char_hash_embedder_is_not_accepted_as_semantic(self):
        s = gs.GeneralSearch(real_docs(), embedder=gs.HashingEmbedder())
        self.assertFalse(s.semantic_available)
        self.assertTrue(s.embedder_rejected)
        with self.assertRaises(gs.SemanticUnavailable):
            s.search("국물", mode="semantic")

    def test_missing_model_is_reported_not_downloaded(self):
        try:
            import fastembed  # noqa: F401
        except Exception:
            self.skipTest("fastembed missing")
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaises(gs.SemanticUnavailable):
                gs.FastEmbedEmbedder("sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
                                     cache_dir=d)  # local_files_only default => no network


@unittest.skipIf(np is None, "numpy missing")
class Fusion(unittest.TestCase):
    def setUp(self):
        self.docs = real_docs()

    def mk(self, **cfg):
        return gs.GeneralSearch(self.docs, embedder=Topic3Embedder(),
                                config=gs.SearchConfig(**cfg))

    def test_semantic_threshold_and_margin(self):
        s = self.mk(semantic_threshold=0.5, semantic_margin=0.0)
        r = s.search("밥물 읽는 법", mode="semantic")
        self.assertEqual(r.status, "answer")
        self.assertEqual(r.hits[0][0].doc_id, "KORNORMS-PRON-18")
        self.assertEqual(self.mk(semantic_threshold=1.01).search("밥물", mode="semantic").status,
                         "abstain")
        self.assertEqual(self.mk(semantic_threshold=0.0, semantic_margin=0.99)
                         .search("밥물", mode="semantic").status, "abstain")
        self.assertEqual(self.mk(semantic_threshold=0.5).search("병원 예약 날씨", mode="semantic").status,
                         "abstain")

    def test_hybrid_requires_lexical_anchor(self):
        # '콩쥐' shares no bigram with the pilot text: semantic is strong, lexical is zero
        strong = dict(hybrid_weight=1.0, hybrid_threshold=0.5, hybrid_min_lex=0.0)
        s = self.mk(**strong)
        self.assertEqual(max(v for _, v in s.lex.scores("콩쥐")), 0.0)
        self.assertEqual(s.search("콩쥐", mode="hybrid").status, "answer")
        self.assertEqual(self.mk(**dict(strong, hybrid_min_lex=0.05)).search("콩쥐", mode="hybrid").status,
                         "abstain")

    def test_alias_overrides_in_hybrid(self):
        r = self.mk(hybrid_threshold=0.95, hybrid_min_lex=0.5).search("제19항", mode="hybrid")
        self.assertEqual(r.status, "answer")
        self.assertEqual(r.hits[0][0].doc_id, "KORNORMS-PRON-19")

    def test_decide_matches_live_search(self):
        s = self.mk(hybrid_weight=0.6, hybrid_threshold=0.4, hybrid_min_lex=0.0)
        for q in ("밥물", "정리", "병원 예약", "제18항"):
            lex = dict(s.lex.scores(q))
            sem = s._sem(q)
            ranked, ok, _ = gs.decide("hybrid", list(s.docs), s._alias_doc(q), lex, sem, s.config)
            r = s.search(q, mode="hybrid")
            self.assertEqual(ok, r.status == "answer", q)
            self.assertEqual(list(r.ranked), ranked)

    def test_index_holds_documents_only(self):
        s = self.mk()
        n = len(s.store._ids)
        for q in ("밥물", "우리 아이 녹음", "정리"):
            s.search(q, mode="hybrid")
        self.assertEqual(len(s.store._ids), n)
        self.assertEqual(sorted(s.store._ids), ["KORNORMS-PRON-18", "KORNORMS-PRON-19"])

    def test_qdrant_local_store_matches_numpy(self):
        try:
            import qdrant_client  # noqa: F401
        except Exception:
            self.skipTest("qdrant-client missing")
        a = gs.GeneralSearch(self.docs, embedder=Topic3Embedder())
        b = gs.GeneralSearch(self.docs, embedder=Topic3Embedder(), store=gs.QdrantStore())
        for q in ("밥물", "정리", "병원"):
            va, vb = a._sem(q), b._sem(q)
            self.assertEqual(set(va), set(vb))
            for k in va:
                self.assertAlmostEqual(va[k], vb[k], places=5)


@unittest.skipUnless(os.environ.get("MALBOM_GS_MODEL") and os.environ.get("MALBOM_GS_CACHE"),
                     "set MALBOM_GS_MODEL and MALBOM_GS_CACHE to run the real local-model smoke test")
class RealLocalModel(unittest.TestCase):
    def test_paraphrase_reaches_right_clause_with_real_embeddings(self):
        emb = gs.FastEmbedEmbedder(os.environ["MALBOM_GS_MODEL"], cache_dir=os.environ["MALBOM_GS_CACHE"])
        docs = gs.load_fixture_docs(os.path.join(FIX, "general_fixture_docs.json"), allow_fixture=True)
        s = gs.GeneralSearch(real_docs() + docs, embedder=emb, allow_fixture=True)
        r = s.search("‘국물’을 왜 ‘궁물’처럼 읽는지 알려 주세요.", mode="semantic")
        self.assertEqual(r.ranked[0][0], "KORNORMS-PRON-18")
        self.assertGreater(r.latency_ms, 0)


if __name__ == "__main__":
    unittest.main()
