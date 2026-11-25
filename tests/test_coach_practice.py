"""음절별 고정 연습 문구(practice-cues.v1) 시험. 합성·팀 검토 예시만 쓴다. 실제 아동 자료·네트워크 없음.

실행: MalBom-rag 체크아웃(기준 + overlay-grace + overlay-practice-copy 합친 것)에서
    python -B -m unittest discover -s tests -p "test_coach_practice.py" -v
또는 overlay-practice-copy/run-tests.sh
"""
import copy
import hashlib
import itertools
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

import coach_common as cc  # noqa: F401  (sys.path 설정: scripts/, coach/src)
import coach_evidence as ce
import malbom_coach_evidence as pkg
from malbom_coach_evidence import pilot as pe
from malbom_coach_evidence import practice as pr
from malbom_coach_evidence import retriever as er

PILOT_DIR = os.path.join(os.path.dirname(os.path.abspath(pkg.__file__)), "data", "pilot")
CASES_FILE = os.path.join(cc.FIX, "practice_synthetic_examples.json")
C18, C19 = "PILOT_NASALIZATION_18", "PILOT_LIQUID_NASALIZATION_19"

# 카탈로그·교차 확인 코드와 별개로 손으로 적은 기대 표(검증 항목 13개).
HAND = {
    "학문": "항문", "작문": "장문", "꽃나무": "꼰나무", "낮말": "난말", "앞날": "암날", "앞문": "암문",
    "입니다": "임니다", "읽는": "잉는", "닦는": "당는",
    "심리": "심니", "종로": "종노", "정리": "정니", "공룡": "공뇽",
}
UNVERIFIED = ("앉는", "닮는", "여덟마리", "달님", "입력", "독립")
# 시험 입력을 바꿨을 때 의도하지 않은 출력 변화를 잡는 고정값. 카탈로그/문구를 일부러 바꿀 때만 갱신한다.
GOLDEN_SHA256 = "04bb87c8ce42ea9c7cf6e57e584bb97bf34382eac09df6ef473514e0b690e5a4"


def jload(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def cases():
    return jload(CASES_FILE)["cases"]


def fresh():
    bundle = pkg.load_internal_pilot(allow_internal_pilot=True)
    return bundle, pr.load_practice_catalog(bundle, allow_internal_pilot=True)


def canonical(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


class Base(unittest.TestCase):
    def setUp(self):
        self.bundle, self.cat = fresh()

    def run_case(self, case):
        return self.cat.cues(case["request"], self.bundle.store, self.bundle.manifest)

    def variant_dir(self, mutate_catalog=None, mutate_evidence=None, mutate_sources=None, reseal=True):
        """파일럿 데이터 복사본(임시)에 변경을 적용한다. 원본은 건드리지 않는다."""
        tmp = tempfile.mkdtemp(prefix="practice-variant-")
        self.addCleanup(shutil.rmtree, tmp, True)
        for name in os.listdir(PILOT_DIR):
            shutil.copy(os.path.join(PILOT_DIR, name), os.path.join(tmp, name))
        for fn, mut in (("practice_cues.json", mutate_catalog), ("evidence.json", mutate_evidence),
                        ("sources.json", mutate_sources)):
            if mut is None:
                continue
            data = jload(os.path.join(tmp, fn))
            mut(data)
            if fn == "practice_cues.json" and reseal:
                data["digest"] = pr.catalog_digest(data)
            with open(os.path.join(tmp, fn), "w", encoding="utf-8") as fh:
                json.dump(data, fh, ensure_ascii=False, indent=2)
        return tmp

    def load_variant(self, tmp):
        bundle = pe.load_pilot(tmp)
        return pr.load_practice_catalog(bundle, allow_internal_pilot=True, directory=tmp)

    def assert_load_fails(self, pattern=None, **kw):
        tmp = self.variant_dir(**kw)
        with self.assertRaises(er.EvidenceDataError) as cm:
            self.load_variant(tmp)
        if pattern:
            self.assertRegex(str(cm.exception), pattern)


# ---------------------------------------------------------------- catalog: version, scope, opt-in
class CatalogLoad(Base):
    def test_versioned_and_sealed(self):
        raw = jload(os.path.join(PILOT_DIR, "practice_cues.json"))
        self.assertEqual(raw["schema"], "practice-cues.v1")
        self.assertEqual(self.cat.version, "pilot-1.0.0")
        self.assertEqual(self.cat.digest, pr.catalog_digest(raw))
        self.assertRegex(self.cat.digest, r"^[0-9a-f]{64}$")
        self.assertEqual(raw["changelog"][-1]["version"], self.cat.version)

    def test_scope_is_internal_pilot_articles_18_19_only(self):
        raw = jload(os.path.join(PILOT_DIR, "practice_cues.json"))
        self.assertEqual((raw["scope"], raw["public"], raw["scope_articles"]),
                         ("internal_pilot_only", False, [18, 19]))
        self.assertEqual({e["article"] for e in raw["examples"]}, {18, 19})
        self.assertEqual({b["article"] for b in raw["bindings"]}, {18, 19})
        self.assertEqual(raw["uses"], {"retraining": False, "clinical_claims": False,
                                       "generated_text": False, "expert_review_claimed": False})

    def test_counts(self):
        self.assertEqual(sorted(e.word for e in self.cat.verified_examples), sorted(HAND))
        self.assertEqual(sorted(e.word for e in self.cat.unverified_examples), sorted(UNVERIFIED))

    def test_requires_explicit_opt_in(self):
        for flag in (False, None, 1, "yes", "True"):
            with self.assertRaises(pe.PilotNotEnabled):
                pr.load_practice_catalog(self.bundle, allow_internal_pilot=flag)
        with self.assertRaises(pe.PilotNotEnabled):
            pr.load_practice_catalog(self.bundle)

    def test_requires_a_pilot_bundle(self):
        with self.assertRaises(er.EvidenceDataError):
            pr.load_practice_catalog(object(), allow_internal_pilot=True)

    def test_no_import_time_state_and_public_list_untouched(self):
        self.assertFalse([k for k, v in vars(pr).items() if isinstance(v, pr.PracticeCatalog)])
        enabled = cc.real_enabled()
        for stage in ("stage-1", "stage-2"):
            self.assertEqual(enabled[stage]["items"], [], "공개 목록은 연습 문구와 무관하게 비어 있어야 한다")

    def test_tamper_without_reseal_is_rejected(self):
        def mut(d):
            d["examples"][0]["word_pronunciation"] = "항문아"
        self.assert_load_fails("digest", mutate_catalog=mut, reseal=False)

    def test_scope_mutations_rejected(self):
        def public(d): d["public"] = True
        def scope(d): d["scope"] = "public"
        def arts(d): d["scope_articles"] = [18, 19, 20]
        def clinical(d): d["uses"]["clinical_claims"] = True
        def retrain(d): d["uses"]["retraining"] = True
        def expert(d): d["uses"]["expert_review_claimed"] = True
        def art20(d): d["examples"].append({"example_id": "X", "article": 20, "word": "학문",
                                            "mapping": {"status": "unverified", "reason": "x"}})
        def drop19(d): d["bindings"] = d["bindings"][:1]
        for mut in (public, scope, arts, clinical, retrain, expert, art20, drop19):
            with self.subTest(mut=mut.__name__):
                self.assert_load_fails(mutate_catalog=mut)

    def test_binding_pins_reject_drift(self):
        def excerpt(d): d["bindings"][0]["excerpt_sha256"] = "0" * 64
        def source(d): d["bindings"][1]["official_text_sha256"] = "1" * 64
        def code(d): d["bindings"][0]["problem_code"] = C19
        def version(d): d["bindings"][0]["version"] = "v2"
        def clause(d): d["bindings"][0]["clause_label"] = "제19항"
        def review(d): d["bindings"][0]["review_status"] = "reviewed"
        for mut in (excerpt, source, code, version, clause, review):
            with self.subTest(mut=mut.__name__):
                self.assert_load_fails(mutate_catalog=mut)

    def test_pilot_data_drift_rejected(self):
        def ev_text(d): d["evidence"][0]["excerpts"][0]["text"] += " "
        def retrain(d): d["sources"][0]["rights"]["retraining"] = True
        def src_hash(d): d["sources"][0]["official_text_sha256"] = "2" * 64
        self.assert_load_fails("excerpt pin", mutate_evidence=ev_text)
        self.assert_load_fails("rights", mutate_sources=retrain)
        self.assert_load_fails("pin mismatch", mutate_sources=src_hash)

    def test_reviewed_state_forces_a_new_catalog_version(self):
        rev = {"status": "reviewed", "reviewer_id": "r-1", "reviewed_at": "2026-11-26", "record_ref": "rec-1"}
        def ev(d):
            for r in d["evidence"]:
                r["expert_review"] = dict(rev)
        def src(d):
            for s in d["sources"]:
                s["expert_review"] = dict(rev)
        tmp = self.variant_dir(mutate_evidence=ev, mutate_sources=src)
        pe.load_pilot(tmp)  # 데이터 자체는 유효하다
        with self.assertRaises(er.EvidenceDataError) as cm:
            self.load_variant(tmp)
        self.assertIn("review", str(cm.exception))


# ---------------------------------------------------------------- mapping verification / withholding data
class MappingVerification(Base):
    def test_verified_entries_match_independent_hand_table(self):
        for ex in self.cat.verified_examples:
            with self.subTest(word=ex.word):
                self.assertEqual(ex.word_pron, HAND[ex.word])
                self.assertEqual(pr.derive_word(ex.word).pron, HAND[ex.word])
                for s in ex.syllables:
                    self.assertEqual(s.pronunciation, HAND[ex.word][s.offset])
                    self.assertNotEqual(s.pronunciation, ex.word[s.offset])

    def test_unverified_entries_carry_no_pronunciation_and_are_not_derivable(self):
        raw = jload(os.path.join(PILOT_DIR, "practice_cues.json"))
        for e in raw["examples"]:
            if e["mapping"]["status"] == "unverified":
                with self.subTest(word=e["word"]):
                    self.assertEqual(set(e), {"example_id", "article", "word", "mapping"})
                    self.assertIsNone(pr.derive_word(e["word"]))
                    self.assertNotIn(HAND.get(e["word"], "\0"), canonical(e))

    def test_cross_check_is_narrow(self):
        for w in ("학교", "나무", "학문이", "앞 날", "", "abc", "입력", "독립", "앉는", "닮는", "여덟마리",
                  "달님", "신라", "밥맛", "국물맛"):
            with self.subTest(word=w):
                self.assertIsNone(pr.derive_word(w))
        d = pr.derive_word("심리")
        self.assertEqual((d.pron, [c.article for c in d.changes]), ("심니", [19]))

    def test_wrong_pronunciation_rejected_even_when_resealed(self):
        def word(d): d["examples"][0]["word_pronunciation"] = "학문"
        def syl(d): d["examples"][0]["syllables"][0]["pronunciation"] = "학"
        def to(d): d["examples"][0]["syllables"][0]["change"]["to"] = "ㄴ"
        def off(d): d["examples"][9]["syllables"][0]["offset"] = 0
        def trig(d): d["examples"][0]["syllables"][0]["change"]["trigger"]["jamo"] = "ㄴ"
        def extra(d): d["examples"][0]["syllables"].append(copy.deepcopy(d["examples"][0]["syllables"][0]))
        def expert(d): d["examples"][0]["mapping"]["expert_review"] = {"status": "reviewed"}
        for mut in (word, syl, to, off, trig, extra, expert):
            with self.subTest(mut=mut.__name__):
                self.assert_load_fails(mutate_catalog=mut)

    def test_cannot_promote_or_demote_without_agreement(self):
        def promote(d):  # 입력: 교차 확인이 못 덮는 낱말을 verified 로 올리려는 시도
            ex = next(e for e in d["examples"] if e["word"] == "입력")
            ex.update({"word_pronunciation": "범니", "syllables": [], "mapping": copy.deepcopy(d["examples"][0]["mapping"])})
        def demote(d):  # 학문을 unverified 로 내리는 것은 교차 확인이 덮으므로 거부(조용한 누락 방지)
            ex = d["examples"][0]
            d["examples"][0] = {"example_id": ex["example_id"], "article": 18, "word": ex["word"],
                                "mapping": {"status": "unverified", "reason": "x"}}
        def leak(d):
            ex = next(e for e in d["examples"] if e["word"] == "입력")
            ex["word_pronunciation"] = "범니"
        for mut in (promote, demote, leak):
            with self.subTest(mut=mut.__name__):
                self.assert_load_fails(mutate_catalog=mut)

    def test_duplicate_or_non_hangul_words_rejected(self):
        def dup(d): d["examples"][1]["word"] = d["examples"][0]["word"]
        def space(d): d["examples"][0]["word"] = "학 문"
        import unicodedata
        def nfd2(d): d["examples"][0]["word"] = unicodedata.normalize("NFD", "학문")
        for mut in (dup, space, nfd2):
            with self.subTest(mut=mut.__name__):
                self.assert_load_fails(mutate_catalog=mut)


# ---------------------------------------------------------------- reviewed synthetic examples (golden)
class SyntheticExamples(Base):
    def test_fixture_is_synthetic_team_reviewed_not_expert_reviewed(self):
        doc = jload(CASES_FILE)
        self.assertEqual(doc["review"]["status"], "team_reviewed_synthetic")
        self.assertEqual(doc["review"]["expert_review"], {"status": "not_reviewed"})
        ids = [c["case_id"] for c in doc["cases"]]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertGreaterEqual(sum(c["expect"]["status"] == "ok" for c in doc["cases"]), 10)
        self.assertGreaterEqual(sum(c["expect"]["status"] == "withheld" for c in doc["cases"]), 20)
        self.assertNotIn("실제", json.dumps(doc["cases"], ensure_ascii=False))

    def test_every_case_matches_expectation(self):
        for case in cases():
            with self.subTest(case=case["case_id"]):
                res = self.run_case(case)
                exp = case["expect"]
                self.assertEqual(res.status, exp["status"])
                got = [list(w) for w in res.withheld]
                self.assertEqual(got, exp["withheld"])
                if exp["status"] == "ok":
                    self.assertEqual(
                        [{"idx": c.target_char_index, "syllable": c.target_syllable, "word": c.word,
                          "syllable_pron": c.syllable_pronunciation, "word_pron": c.word_pronunciation,
                          "example_id": c.example_id} for c in res.cues], exp["cues"])
                    self.assertEqual(res.reason, "matched")
                else:
                    self.assertEqual(res.reason, exp["reason"])
                    self.assertEqual(res.cues, ())

    def test_expected_pronunciations_agree_with_hand_table(self):
        for case in cases():
            for c in case["expect"].get("cues", []):
                self.assertEqual(c["word_pron"], HAND[c["word"]], case["case_id"])

    def test_output_shape_and_target_only_content(self):
        res = self.run_case(next(c for c in cases() if c["case_id"] == "ok-18-hakmun-apnal"))
        pub = res.public()
        self.assertEqual(pub["schema_version"], "practice-cue.v1")
        self.assertEqual((pub["status"], pub["catalog_version"], pub["utterance_id"]),
                         ("ok", "pilot-1.0.0", "syn-001"))
        cue = pub["cues"][0]
        self.assertEqual(cue["target_pronunciation"], {"syllable": "항", "word": "항문"})
        self.assertEqual(cue["lines"]["target"], "목표 발음  ‘학문’ → [항문]")
        self.assertEqual(cue["lines"]["syllable"], "표시된 음절  ‘학’ → [항]")
        self.assertEqual(cue["lines"]["change"], "소리 변화  받침 ㄱ → ㅇ  (뒤 음절 ‘문’의 첫소리 ㅁ 앞)")
        self.assertEqual(cue["lines"]["practice"], ["연습 1  음절 따라 말하기: [항]",
                                                     "연습 2  낱말 따라 말하기: [항문]",
                                                     "연습 3  낱말 두 번 이어 말하기: [항문] [항문]"])
        self.assertEqual(set(cue), {"target_char_index", "target_syllable", "problem_code", "example_id",
                                    "word", "target_pronunciation", "lines", "citation", "label"})
        c19 = self.run_case(next(c for c in cases() if c["case_id"] == "ok-19-simni")).public()["cues"][0]
        self.assertEqual(c19["lines"]["change"], "소리 변화  첫소리 ㄹ → ㄴ  (앞 음절 ‘심’의 받침 ㅁ 뒤)")
        self.assertEqual(c19["lines"]["syllable"], "표시된 음절  ‘리’ → [니]")


# ---------------------------------------------------------------- scope and citation requirements
class ScopeAndCitation(Base):
    def ok_cues(self):
        for case in cases():
            if case["expect"]["status"] == "ok":
                yield case, self.run_case(case)

    def test_every_cue_carries_a_pinned_official_citation(self):
        n = 0
        for case, res in self.ok_cues():
            gate = er.retrieve_evidence(case["request"], self.bundle.store, self.bundle.manifest)
            for cue in res.cues:
                n += 1
                c = cue.citation
                art = 18 if cue.problem_code == C18 else 19
                eid = f"KN-PRON-{art}"
                self.assertEqual(c["citation_id"], f"{eid}@v1#e1")
                self.assertIn(c["citation_id"], gate.citation_ids)  # 기존 조회기가 낸 인용과 같은 것
                self.assertEqual((c["clause"], c["source_id"]), (f"제{art}항", f"KORNORMS-PRON-{art}"))
                self.assertEqual(c["url"], "https://korean.go.kr/kornorms/regltn/regltnView.do?regltn_code=0002")
                self.assertIn("국립국어원", c["institution"])
                self.assertEqual(c["document"], "표준어 규정 제2부 표준 발음법")
                src = self.bundle.registry.get(c["source_id"])
                self.assertEqual(c["official_text_sha256"], src.official_text_sha256)
                self.assertEqual(c["retrieved_at"], src.retrieved_at)
                self.assertEqual(c["excerpt"], self.bundle.store.get(eid, "v1").excerpts[0].text)
                self.assertEqual((c["label"], c["expert_review"], c["scope"]),
                                 (pkg.NOT_REVIEWED_LABEL, "not_reviewed", "internal_pilot_only"))
                self.assertEqual(cue.public()["label"], "팀 작성 설명 · 전문가 검수 전")
        self.assertGreaterEqual(n, 14)

    def test_never_claims_review_and_never_copies_official_clause(self):
        quotes = [self.bundle.registry.get(s).official_quote for s in ("KORNORMS-PRON-18", "KORNORMS-PRON-19")]
        for case, res in self.ok_cues():
            text = res.to_json()
            self.assertNotIn("검수 완료", text)
            self.assertNotIn("reviewed\"", text.replace("not_reviewed\"", ""))
            for q in quotes:
                self.assertNotIn(q, text)
            for cue in res.cues:
                for line in (cue.lines["target"], cue.lines["syllable"], cue.lines["change"], *cue.lines["practice"]):
                    for q in quotes:
                        self.assertNotIn(q, line)

    def test_commentary_and_other_articles_are_out_of_scope(self):
        raw = jload(os.path.join(PILOT_DIR, "practice_cues.json"))
        text = json.dumps(raw["examples"], ensure_ascii=False)
        for word in ("해설", "더 알아보기", "연혁", "북한"):
            self.assertNotIn(word, text)
        self.assertFalse(self.bundle.registry.get("KORNORMS-PRON-18").retraining_ok)
        self.assertFalse(self.bundle.registry.get("KORNORMS-PRON-19").retraining_ok)

    def test_released_evidence_outside_the_catalog_gets_no_cue(self):
        recs = [json.loads(json.dumps(r)) for r in self.bundle.records]
        recs.append({"evidence_id": "KN-PRON-20", "version": "v1", "problem_codes": ["PILOT_OTHER_20"],
                     "citable": True, "source_id": "KORNORMS-PRON-20",
                     "excerpts": [{"excerpt_id": "e1", "text": "합성 시험용 다른 조항 설명."}]})
        store = er.EvidenceStore(recs)
        manifest = er.ReleaseManifest(frozenset(self.bundle.manifest.entries | {("KN-PRON-20", "v1")}))
        req = {"utterance_id": "syn-050", "target_text": "학문", "assessment_source": "validated_comparison",
               "assessment": "difference",
               "approved_refs": [{"target_char_index": 0, "target_syllable": "학", "problem_code": "PILOT_OTHER_20"}],
               "approved_evidence": [{"evidence_id": "KN-PRON-20", "version": "v1"}]}
        self.assertEqual(er.retrieve_evidence(req, store, manifest).status, er.OK)  # 근거 게이트는 통과
        res = self.cat.cues(req, store, manifest)
        self.assertEqual((res.status, [w[2] for w in res.withheld]), ("withheld", [pr.R_NO_BINDING]))

    def test_changed_evidence_text_withholds(self):
        recs = [json.loads(json.dumps(r)) for r in self.bundle.records]
        recs[0]["excerpts"][0]["text"] += " (수정)"
        store = er.EvidenceStore(recs)
        case = next(c for c in cases() if c["case_id"] == "ok-18-hakmun-apnal")
        res = self.cat.cues(case["request"], store, self.bundle.manifest)
        self.assertEqual((res.status, {w[2] for w in res.withheld}), ("withheld", {pr.R_EVIDENCE_CHANGED}))

    def test_not_citable_or_unreleased_evidence_withholds(self):
        case = next(c for c in cases() if c["case_id"] == "ok-18-kkotnamu")
        recs = [json.loads(json.dumps(r)) for r in self.bundle.records]
        recs[0]["citable"] = False
        res = self.cat.cues(case["request"], er.EvidenceStore(recs), self.bundle.manifest)
        self.assertEqual((res.status, res.reason), ("withheld", "no_matching_evidence"))
        res = self.cat.cues(case["request"], self.bundle.store, er.ReleaseManifest(frozenset()))
        self.assertEqual((res.status, res.reason), ("withheld", "no_approved_or_released_evidence"))

    def test_syllable_restricted_evidence_is_respected(self):
        recs = [json.loads(json.dumps(r)) for r in self.bundle.records]
        recs[0]["syllables"] = ["작"]  # 근거가 '작'에만 허용됨
        store = er.EvidenceStore(recs)
        res = self.cat.cues(next(c for c in cases() if c["case_id"] == "ok-18-kkotnamu")["request"],
                            store, self.bundle.manifest)
        self.assertEqual(res.status, "withheld")

    def test_withheld_public_output_is_indistinguishable(self):
        shapes = set()
        for case in cases():
            if case["expect"]["status"] == "withheld":
                pub = self.run_case(case).public()
                shapes.add(canonical(pub))
                self.assertEqual(set(pub), {"schema_version", "catalog_version", "status", "cues"})
                self.assertEqual(pub["cues"], [])
        self.assertEqual(len(shapes), 1)
        for case, res in self.ok_cues():
            self.assertNotIn("reason", canonical(res.public()))
            self.assertNotIn("withheld", canonical(res.public()))


# ---------------------------------------------------------------- no clinical claims
class NoClinicalClaims(Base):
    def all_lines(self):
        for ex in self.cat.verified_examples:
            for syl in ex.syllables:
                lines = self.cat._lines(ex, syl)
                yield from (lines["target"], lines["syllable"], lines["change"], *lines["practice"])

    def test_lint_unit(self):
        for bad in ("진단", "치료 효과", "발음이 정상", "개선됩니다", "오류", "원인은", "ㄱ 대신 ㅇ", "발음했습니다", "교정"):
            self.assertIsNotNone(pr.lint_claims(bad), bad)
        for good in ("목표 발음  ‘학문’ → [항문]", "연습 1  음절 따라 말하기: [항]"):
            self.assertIsNone(pr.lint_claims(good), good)

    def test_every_rendered_line_is_claim_free_and_target_only(self):
        n = 0
        for line in self.all_lines():
            n += 1
            self.assertIsNone(pr.lint_claims(line), line)
            self.assertTrue(line.isprintable())
            self.assertLessEqual(len(line), 80)
            for obs in ("했", "하였", "합니다", "됩니다", "아이", "아동", "당신", "틀리"):  # 관찰·평가 서술 금지
                self.assertNotIn(obs, line, line)
        self.assertEqual(n, 13 * 6)  # 검증 항목 13개 x (목표, 음절, 변화, 연습 3)

    def test_templates_with_claims_or_unknown_fields_are_rejected(self):
        def tpl(path, value):
            def mut(d):
                t = d["templates"]
                for k in path[:-1]:
                    t = t[k]
                t[path[-1]] = value
            return mut
        for path, value in ((("target",), "목표 발음 치료 ‘{word}’"), (("practice", 0), "연습 효과 [{syl_pron}]"),
                            (("change", "18"), "받침 {from} 대신 {to}"), (("syllable",), "{word.__class__}"),
                            (("target",), "{word!r}"), (("target",), "{unknown}"), (("practice", 1), "{word:>10}"),
                            (("target",), "목표\n발음 {word}")):
            with self.subTest(path=path, value=value):
                self.assert_load_fails(mutate_catalog=tpl(path, value))

    def test_catalog_text_has_no_claim_terms_outside_documented_fields(self):
        raw = jload(os.path.join(PILOT_DIR, "practice_cues.json"))
        for part in ("templates", "examples"):
            for s in _strings(raw[part]):
                if part == "examples" and s in ("verified", "unverified"):
                    continue
                self.assertIsNone(pr.lint_claims(s), s)


def _strings(obj):
    if isinstance(obj, str):
        yield obj
    elif isinstance(obj, dict):
        for k, v in obj.items():
            yield from _strings(k)
            yield from _strings(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from _strings(v)


# ---------------------------------------------------------------- determinism
class Determinism(Base):
    def test_repeated_calls_identical(self):
        for case in cases():
            a = self.run_case(case).to_json()
            b = self.run_case(case).to_json()
            self.assertEqual(a, b, case["case_id"])

    def test_fresh_catalog_loads_give_identical_output(self):
        other_bundle, other = fresh()
        for case in cases():
            self.assertEqual(self.run_case(case).to_json(),
                             other.cues(case["request"], other_bundle.store, other_bundle.manifest).to_json())

    def test_input_order_does_not_matter(self):
        case = next(c for c in cases() if c["case_id"] == "ok-mixed-18-19")
        base = self.run_case(case).to_json()
        req = copy.deepcopy(case["request"])
        for refs in itertools.permutations(req["approved_refs"]):
            for appr in itertools.permutations(req["approved_evidence"]):
                r = dict(req, approved_refs=list(refs), approved_evidence=list(appr))
                self.assertEqual(self.cat.cues(r, self.bundle.store, self.bundle.manifest).to_json(), base)

    def test_golden_digest_of_all_public_outputs(self):
        out = {c["case_id"]: self.run_case(c).public() for c in cases()}
        self.assertEqual(hashlib.sha256(canonical(out).encode("utf-8")).hexdigest(), GOLDEN_SHA256,
                         "출력이 바뀌었다. 의도한 카탈로그 변경이면 catalog_version 을 올리고 이 값을 갱신한다.")

    def test_cross_process_with_different_hash_seeds(self):
        coach_src = os.path.join(cc.ROOT, "coach", "src")
        outs = []
        for seed in ("0", "1", "98765"):
            env = dict(os.environ, PYTHONHASHSEED=seed, PYTHONPATH=coach_src, PYTHONDONTWRITEBYTECODE="1")
            p = subprocess.run([sys.executable, "-B", "-m", "malbom_coach_evidence.practice", "run",
                                "--allow-internal-pilot", "--cases", CASES_FILE],
                               capture_output=True, text=True, env=env, timeout=60)
            self.assertEqual(p.returncode, 0, p.stderr)
            outs.append(p.stdout)
        self.assertEqual(len(set(outs)), 1)
        here = {c["case_id"]: self.run_case(c).public() for c in cases()}
        self.assertEqual(json.loads(outs[0]), json.loads(canonical(here)))


# ---------------------------------------------------------------- integration with the existing Grace path
class Integration(Base):
    def test_max_report_to_cue_through_build_request(self):
        rel = cc.pilot_release()
        payload = ce.build_request(cc.pilot_report(), [cc.REF18], cc.APPROVED18)
        res = self.cat.cues(payload, rel.store, rel.manifest)
        self.assertEqual((res.status, res.cues[0].word_pronunciation, res.cues[0].target_char_index), ("ok", "항문", 0))

    def test_unvalidated_reports_never_reach_cues(self):
        for over in ({"assessment": "uncertain"}, {"assessment": "match"}, {"assessment_source": "asr_only"}):
            with self.subTest(over=over):
                with self.assertRaises(ce.NotApprovedAssessment):
                    ce.build_request(cc.pilot_report(**over), [cc.REF18], cc.APPROVED18)

    def test_snapshot_path_gives_same_output(self):
        rel = cc.pilot_release()
        snap = ce.export_snapshot(rel)
        store, manifest = pkg.load_release_snapshot(snap, allow_internal_pilot=True)
        for case in cases():
            self.assertEqual(self.cat.cues(case["request"], store, manifest).to_json(),
                             self.run_case(case).to_json(), case["case_id"])
        with self.assertRaises(pe.PilotNotEnabled):
            pkg.load_release_snapshot(snap)

    def test_empty_public_release_gives_no_cue(self):
        res = self.cat.cues(cases()[0]["request"], er.EvidenceStore([]), er.ReleaseManifest(frozenset()))
        self.assertEqual(res.status, "withheld")

    def test_ids_keep_the_agreed_namespaces(self):
        res = self.run_case(next(c for c in cases() if c["case_id"] == "ok-19-simni"))
        cue = res.cues[0]
        self.assertEqual((cue.problem_code, cue.target_char_index, cue.target_syllable), (C19, 1, "리"))
        self.assertNotIn(cue.problem_code, ("TARGET_MATCH", "SYLLABLE_DIFFERENCE", "REVIEW_REQUIRED"))
        self.assertRegex(cue.utterance_id, r"^[A-Za-z0-9_-]{1,128}$")


class Cli(unittest.TestCase):
    def run_cli(self, *args):
        env = dict(os.environ, PYTHONPATH=os.path.join(cc.ROOT, "coach", "src"), PYTHONDONTWRITEBYTECODE="1")
        return subprocess.run([sys.executable, "-B", "-m", "malbom_coach_evidence.practice", *args],
                              capture_output=True, text=True, env=env, timeout=60)

    def test_check_needs_opt_in(self):
        ok = self.run_cli("check", "--allow-internal-pilot")
        self.assertEqual(ok.returncode, 0, ok.stderr)
        info = json.loads(ok.stdout)
        self.assertEqual((info["catalog_version"], info["verified"], info["unverified"]), ("pilot-1.0.0", 13, 6))
        bad = self.run_cli("check")
        self.assertEqual(bad.returncode, 1)
        self.assertIn("PilotNotEnabled", bad.stderr)

    def test_digest_command_matches_file(self):
        p = self.run_cli("digest", os.path.join(PILOT_DIR, "practice_cues.json"))
        self.assertEqual(p.stdout.strip(), jload(os.path.join(PILOT_DIR, "practice_cues.json"))["digest"])


if __name__ == "__main__":
    unittest.main()
