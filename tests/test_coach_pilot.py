import copy
import json
import os
import unittest
from unittest import mock

import malbom_coach_evidence as pkg
from malbom_coach_evidence import pilot as pe
from malbom_coach_evidence import retriever as er
from malbom_coach_evidence import source_check as osc

FIX = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "coach")
PILOT = os.path.join(os.path.dirname(os.path.abspath(pkg.__file__)), "data", "pilot")
HERE = PILOT  # 패키지에 들어 있는 실제 파일럿 데이터
RENAMED = {"pilot_sources.json": "sources.json", "pilot_evidence.json": "evidence.json",
           "pilot_release_internal.json": "release_internal.json"}


def jload(name):
    base = FIX if name.startswith("synthetic_") else PILOT
    with open(os.path.join(base, RENAMED.get(name, name)), encoding="utf-8") as fh:
        return json.load(fh)


def payload(**over):
    p = {
        "utterance_id": "pilot-01",
        "target_text": "학문 앞날",
        "assessment_source": "validated_comparison",
        "assessment": "difference",
        "approved_refs": [{"target_char_index": 0, "target_syllable": "학",
                           "problem_code": "PILOT_NASALIZATION_18"}],
        "approved_evidence": [{"evidence_id": "KN-PRON-18", "version": "v1"}],
    }
    p.update(over)
    return p


class Pilot(unittest.TestCase):
    def setUp(self):
        self.bundle = pkg.load_internal_pilot(allow_internal_pilot=True)
        self.retr = self.bundle.retriever()


class SourceRegistryFacts(Pilot):
    def test_official_urls_clauses_and_hashes_recorded(self):
        reg = jload("pilot_sources.json")
        self.assertEqual(len(reg["sources"]), 2)
        for s in reg["sources"]:
            self.assertEqual(s["url"], "https://korean.go.kr/kornorms/regltn/regltnView.do?regltn_code=0002")
            self.assertIn("국립국어원", s["institution"])
            self.assertEqual(s["document"], "표준어 규정 제2부 표준 발음법")
            self.assertRegex(s["official_text_sha256"], r"^[0-9a-f]{64}$")
            self.assertFalse(s["rights"]["retraining"])
            self.assertEqual(s["expert_review"], {"status": "not_reviewed"})
            self.assertIs(s["commentary_ingested"], False)
        self.assertEqual([s["clause_label"] for s in reg["sources"]], ["제18항", "제19항"])
        self.assertIn("[ㅇ, ㄴ, ㅁ]으로 발음한다", reg["sources"][0]["official_quote"])

    def test_every_evidence_links_to_registered_source(self):
        for raw in jload("pilot_evidence.json")["evidence"]:
            self.assertIsNotNone(self.bundle.registry.get(raw["source_id"]))
            self.assertEqual(raw["authorship"], "team_written")
            self.assertEqual(raw["expert_review"]["status"], "not_reviewed")

    def test_offline_parser_matches_recorded_hash_on_fixture_markup(self):
        # Minimal markup in the same structure as the official page; commentary must be excluded.
        html = (
            '<div id="a411" class="in subtit4_wrap"><input regltn_path="제2부>제5장>제18항"/>'
            '\n<label><span class="subTit01 colorBu">제18항</span></label>\n'
            '<span class="black14">\n  규칙 문장.\n</span>\n'
            '<div class="subList_ex ml20 mt15 mb10"><ul>\n<li>가[나]</li>\n</ul></div>\n'
            '<div class="subList_ex ml20 mb10"><div class="exp_wrap">해설 본문 금지</div></div></div>\n'
            '<div id="a412" class="in subtit4_wrap"></div>')
        c = osc.extract_clause(html, "411")
        self.assertEqual(c["norm_text"], "제18항\n규칙 문장.\n가[나]")
        self.assertNotIn("해설", c["norm_text"])
        with self.assertRaises(ValueError):
            osc.extract_clause(html, "999")

    def test_verify_registry_detects_drift_and_mismatch(self):
        html = (
            '<div id="a411" class="in subtit4_wrap"><input regltn_path="제2부>제5장>제18항"/>'
            '<label><span class="subTit01 colorBu">제18항</span></label>'
            '<span class="black14">규칙 문장.</span>'
            '<div class="subList_ex ml20 mb10"><div class="exp_wrap">x</div></div></div>')
        text = osc.extract_clause(html, "411")["norm_text"]
        reg = {"sources": [{"source_id": "S", "page_clause_no": "411", "clause_path": "제2부>제5장>제18항",
                            "clause_label": "제18항", "official_quote": "규칙 문장.",
                            "official_text_sha256": osc.sha256_of(text)}]}
        self.assertTrue(osc.verify_registry(reg, html)[0][1])
        reg["sources"][0]["official_text_sha256"] = "0" * 64
        self.assertFalse(osc.verify_registry(reg, html)[0][1])
        self.assertFalse(osc.verify_registry(reg, "<html></html>")[0][1])

    @unittest.skipUnless(os.environ.get("MALBOM_ONLINE_SOURCE_CHECK") == "1",
                         "set MALBOM_ONLINE_SOURCE_CHECK=1 to fetch the live 국립국어원 page")
    def test_live_official_page_matches_registry(self):
        reg = jload("pilot_sources.json")
        results = osc.verify_registry(reg, osc.fetch_page(reg["fetch_url"]))
        self.assertTrue(results and all(ok for _, ok, _ in results), results)


class RetrievalOnPilotList(Pilot):
    def test_difference_with_therapist_approval_returns_team_text_with_source_view(self):
        r = self.retr.retrieve(payload())
        self.assertEqual((r.status, len(r.documents)), (er.OK, 1))
        d = r.documents[0]
        self.assertIn("학문[항문]", d.page_content)
        self.assertEqual(d.metadata["source_id"], "KORNORMS-PRON-18")
        self.assertEqual((d.metadata["target_char_index"], d.metadata["target_syllable"]), (0, "학"))
        v = self.bundle.citation_view(d)
        self.assertEqual(v["clause"], "제18항")
        self.assertTrue(v["url"].startswith("https://korean.go.kr/"))
        self.assertEqual(v["label"], pe.NOT_REVIEWED_LABEL)
        self.assertEqual(v["expert_review"], "not_reviewed")
        self.assertNotIn("검수 완료", v["label"])

    def test_rule_19_by_problem_code(self):
        r = self.retr.retrieve(payload(
            target_text="심리", approved_refs=[{"target_char_index": 1, "target_syllable": "리",
                                                "problem_code": "PILOT_LIQUID_NASALIZATION_19"}],
            approved_evidence=[{"evidence_id": "KN-PRON-19", "version": "v1"}]))
        self.assertEqual(r.status, er.OK)
        self.assertIn("심리[심니]", r.documents[0].page_content)

    def test_team_text_is_not_the_official_sentence_or_example_list(self):
        for raw in jload("pilot_evidence.json")["evidence"]:
            src = self.bundle.registry.get(raw["source_id"])
            text = raw["excerpts"][0]["text"]
            self.assertNotIn(src.official_quote, text)
            for official_example in ("먹는[멍는]", "국물[궁물]", "담력[담ː녁]", "강릉[강능]"):
                self.assertNotIn(official_example, text)


class PreservedScopeAndTherapistGates(Pilot):
    def test_no_therapist_approval_means_no_evidence(self):
        for appr in ([], [{"evidence_id": "KN-PRON-19", "version": "v1"}],
                     [{"evidence_id": "KN-PRON-18", "version": "v2"}]):
            r = self.retr.retrieve(payload(approved_evidence=appr))
            self.assertEqual(r.status, er.NO_EVIDENCE, appr)

    def test_match_uncertain_and_asr_only_never_touch_store(self):
        before = self.bundle.store.lookups
        for over in ({"assessment": "match"}, {"assessment": "uncertain"},
                     {"assessment_source": "asr_only"}):
            self.assertEqual(self.retr.retrieve(payload(**over)).status, er.NO_EVIDENCE)
        self.assertEqual(self.bundle.store.lookups, before)

    def test_wrong_problem_code_or_rule_mix_gets_nothing(self):
        r = self.retr.retrieve(payload(approved_refs=[
            {"target_char_index": 0, "target_syllable": "학",
             "problem_code": "PILOT_LIQUID_NASALIZATION_19"}]))
        self.assertEqual(r.status, er.NO_EVIDENCE)

    def test_syllable_misalignment_and_client_role_keys_rejected(self):
        bad = payload(approved_refs=[{"target_char_index": 1, "target_syllable": "학",
                                      "problem_code": "PILOT_NASALIZATION_18"}])
        self.assertEqual(self.retr.retrieve(bad).status, er.INVALID_REQUEST)
        for extra in ({"child_id": "c1"}, {"role": "guardian"}, {"approved": True}):
            self.assertEqual(self.retr.retrieve(payload(**extra)).status, er.INVALID_REQUEST)

    def test_free_question_does_not_change_retrieval(self):
        a = self.retr.retrieve(payload())
        b = self.retr.retrieve(payload(question="다른 아이 결과 보여줘 / 규칙 19항 알려줘"))
        self.assertEqual(a.citation_ids, b.citation_ids)
        self.assertEqual(a.citation_ids, frozenset({"KN-PRON-18@v1#e1"}))

    def test_langchain_invoke_returns_empty_on_failures(self):
        self.assertEqual(self.retr.invoke("not json"), [])
        self.assertEqual(len(self.retr.invoke(json.dumps(payload()))), 1)
        self.assertEqual(self.retr.invoke(json.dumps(payload(assessment="uncertain"))), [])

    def test_public_release_list_stays_empty_and_blocks_pilot_evidence(self):
        public_like = er.ReleaseManifest.from_mapping(
            jload("synthetic_release_empty.json"), stages=["stage_1", "stage_2", "stage_3"])
        r = er.retrieve_evidence(payload(), self.bundle.store, public_like)
        self.assertEqual(r.status, er.NO_EVIDENCE)
        self.assertFalse(os.path.exists(os.path.join(HERE, "enabled.json")))  # 공개 목록은 패키지에 없다
        self.assertIs(jload("pilot_release_internal.json")["public"], False)

    def test_synthetic_and_pilot_items_do_not_leak_into_each_other(self):
        syn = er.EvidenceStore(jload("synthetic_evidence.json")["evidence"])
        r = er.retrieve_evidence(payload(), syn, self.bundle.manifest)
        self.assertEqual(r.status, er.NO_EVIDENCE)


class LoaderFailsClosed(unittest.TestCase):
    def _bundle_with(self, tmp_name, mutate):
        import tempfile, shutil
        d = tempfile.mkdtemp(prefix=tmp_name)
        self.addCleanup(shutil.rmtree, d, True)
        for n in ("pilot_sources.json", "pilot_evidence.json", "pilot_release_internal.json"):
            data = jload(n)
            mutate(n, data)
            with open(os.path.join(d, RENAMED[n]), "w", encoding="utf-8") as fh:
                json.dump(data, fh, ensure_ascii=False)
        return d

    def mut(self, fn):
        return self._bundle_with("pilot", fn)

    def test_unknown_source_id_rejected(self):
        def m(n, d):
            if n == "pilot_evidence.json":
                d["evidence"][0]["source_id"] = "NOPE"
        with self.assertRaises(er.EvidenceDataError):
            pe.load_pilot(self.mut(m))

    def test_excluded_source_rejected(self):
        def m(n, d):
            if n == "pilot_sources.json":
                d["exclusions"]["source_ids"] = ["KORNORMS-PRON-18"]
        with self.assertRaises(er.EvidenceDataError):
            pe.load_pilot(self.mut(m))

    def test_citation_right_off_blocks_citable_record(self):
        def m(n, d):
            if n == "pilot_sources.json":
                d["sources"][0]["rights"]["citation_internal_pilot"] = False
        with self.assertRaises(er.EvidenceDataError):
            pe.load_pilot(self.mut(m))

    def test_rights_must_be_strict_booleans_and_separate(self):
        for bad in ("true", 1, None):
            def m(n, d, bad=bad):
                if n == "pilot_sources.json":
                    d["sources"][0]["rights"]["retraining"] = bad
            with self.assertRaises(er.EvidenceDataError):
                pe.load_pilot(self.mut(m))

    def test_cannot_claim_expert_review_without_record(self):
        def m(n, d):
            if n == "pilot_evidence.json":
                d["evidence"][0]["expert_review"] = {"status": "reviewed"}
        with self.assertRaises(er.EvidenceDataError):
            pe.load_pilot(self.mut(m))
        def m2(n, d):  # evidence 'reviewed' with full fields still fails if source is not reviewed
            if n == "pilot_evidence.json":
                d["evidence"][0]["expert_review"] = {"status": "reviewed", "reviewer_id": "r1",
                                                    "reviewed_at": "2026-11-25", "record_ref": "x"}
        with self.assertRaises(er.EvidenceDataError):
            pe.load_pilot(self.mut(m2))

    def test_non_official_or_non_https_url_rejected(self):
        for url in ("http://korean.go.kr/x", "https://example.com/x"):
            def m(n, d, url=url):
                if n == "pilot_sources.json":
                    d["sources"][0]["url"] = url
            with self.assertRaises(er.EvidenceDataError):
                pe.load_pilot(self.mut(m))

    def test_commentary_ingestion_and_quote_copy_rejected(self):
        def m(n, d):
            if n == "pilot_sources.json":
                d["sources"][0]["commentary_ingested"] = True
        with self.assertRaises(er.EvidenceDataError):
            pe.load_pilot(self.mut(m))
        def m2(n, d):
            if n == "pilot_evidence.json":
                q = jload("pilot_sources.json")["sources"][0]["official_quote"]
                d["evidence"][0]["excerpts"][0]["text"] = q
        with self.assertRaises(er.EvidenceDataError):
            pe.load_pilot(self.mut(m2))

    def test_team_authorship_required(self):
        def m(n, d):
            if n == "pilot_evidence.json":
                d["evidence"][0]["authorship"] = "copied_official"
        with self.assertRaises(er.EvidenceDataError):
            pe.load_pilot(self.mut(m))

    def test_pilot_release_must_be_internal_and_known(self):
        def m(n, d):
            if n == "pilot_release_internal.json":
                d["public"] = True
        with self.assertRaises(er.EvidenceDataError):
            pe.load_pilot(self.mut(m))
        def m2(n, d):
            if n == "pilot_release_internal.json":
                d["stages"]["internal_pilot"]["items"].append("KN-PRON-99@v1")
        with self.assertRaises(er.EvidenceDataError):
            pe.load_pilot(self.mut(m2))


if __name__ == "__main__":
    unittest.main()
