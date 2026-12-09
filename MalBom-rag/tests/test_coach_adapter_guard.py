"""음소 단위 인식 차이(malbom_adapter)만으로는 근거를 요청할 수 없음을 실제 어댑터 출력으로 시험한다."""
import contextlib
import io
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from coach_common import ROOT, APPROVED18, REF18, ce, fixture, pilot_release, pilot_report, pkg  # noqa: E402

import malbom_adapter  # noqa: E402  (저장소의 실제 어댑터)

# 합성 음소 대응표(실제 data/rules/malbom-phone-map.json 이 아니다): 어댑터 selftest 가 쓰는 기호만.
TABLE = {"aa": "ㅏ@nucleus", "k0": "ㄱ@onset", "kk": "ㄲ@onset", "ii": "ㅣ@nucleus", "nf": "ㄴ@coda",
         "xx": "ㅡ@nucleus", "tf": "ㄷ@coda"}
ITEM = {
    "sample_id": "007", "reference_text": "시험", "reference_phones": ["aa", "k0", "ii", "nf"],
    "predicted_phones": ["aa", "kk", "xx", "ii", "nf", "nf"],
    "differences": [
        {"operation": "substitution", "reference": "k0", "predicted": "kk", "reference_index": 1,
         "predicted_index": 1, "event_index": 1, "confidence": 0.9},
        {"operation": "insertion", "reference": None, "predicted": "xx", "reference_index": None,
         "predicted_index": 2, "event_index": 2, "confidence": 0.5, "requires_review": True,
         "review_reasons": ["recognition_difference"]},
    ],
}


class PhoneOnlyNeverJudges(unittest.TestCase):
    def setUp(self):
        self.queries = malbom_adapter.convert_item(ITEM, TABLE)
        self.release = pilot_release()

    def test_adapter_output_has_no_rule_or_syllable_reference(self):
        q = self.queries[0]
        self.assertEqual(q["target"].get("rule_ids", []), [])  # 음소 문맥에서 규칙 ID를 추측하지 않는다
        self.assertNotIn("char_range", q["target"])  # 음절 위치를 모르므로 음절 참조를 만들 수 없다

    def test_phone_queries_are_not_requests(self):
        store, manifest = self.release.load()
        for q in self.queries:
            with self.subTest(segment=q["segment_id"]):
                with self.assertRaises(ce.NotApprovedAssessment):
                    ce.build_request(q, [REF18], APPROVED18)
                res = pkg.retrieve_evidence(q, store, manifest)
                self.assertEqual((res.status, res.documents), (pkg.NO_EVIDENCE, ()))
        self.assertEqual(store.lookups, 0)

    def test_forged_phone_query_with_validated_labels_is_refused(self):
        store, manifest = self.release.load()
        for q in self.queries:
            forged = dict(q, assessment_source="validated_comparison", assessment="difference",
                          utterance_id="007", target_text="시험", differences=[],
                          approved_refs=[REF18], approved_evidence=APPROVED18)
            with self.assertRaises(ce.NotApprovedAssessment):
                ce.build_request(forged, [REF18], APPROVED18)
            res = pkg.retrieve_evidence(forged, store, manifest)  # 알 수 없는 키 → 거부
            self.assertEqual((res.status, res.documents), (pkg.INVALID_REQUEST, ()))
        self.assertEqual(store.lookups, 0)

    def test_rule_ids_on_a_phone_query_do_not_open_the_rag_gate(self):
        q = dict(self.queries[0])
        q["target"] = dict(q["target"], rule_ids=["SPR-18"])
        res = ce.retrieve_for_report(q, [REF18], APPROVED18, self.release)
        self.assertEqual((res.status, res.reason), (pkg.NO_EVIDENCE, "phone_level_query_is_not_an_assessment"))

    def test_review_flags_on_difference_rows_block(self):
        for flag in ("requires_review", "excluded_from_feedback"):
            row = {"utterance_id": "pilot-01", "target_char_index": 0, "target_syllable": "학", flag: True}
            res = ce.retrieve_for_report(pilot_report(differences=[row]), [REF18], APPROVED18, self.release)
            self.assertEqual((res.status, res.reason), (pkg.NO_EVIDENCE, "difference_pending_review"), flag)
        self.assertEqual(self.release.store.lookups, 0)

    def test_utterance_id_agrees_with_adapter_sample_id(self):
        for q in self.queries:
            self.assertEqual(ce.utterance_id_from_adapter_query(q), ITEM["sample_id"])
        self.assertEqual(ce.utterance_id_from_adapter_query({"segment_id": "pilot-01-ev003"}), "pilot-01")
        for bad in ({}, {"segment_id": "x"}, {"segment_id": "../x-ev001"}, None):
            with self.assertRaises(ValueError):
                ce.utterance_id_from_adapter_query(bad)

    def test_validated_report_with_server_refs_gets_evidence(self):
        res = ce.retrieve_for_report(pilot_report(), [REF18], APPROVED18, self.release)
        self.assertEqual((res.status, len(res.documents)), (pkg.OK, 1))

    def test_assessment_gates_before_store(self):
        cases = [pilot_report(assessment="uncertain"), pilot_report(assessment="match", differences=[]),
                 pilot_report(assessment_source="asr_only"), pilot_report(assessment_source="client"),
                 pilot_report(differences=[]), pilot_report(differences=[{"utterance_id": "other", "target_char_index": 0, "target_syllable": "학"}]),
                 "not a mapping", None]
        for c in cases:
            res = ce.retrieve_for_report(c, [REF18], APPROVED18, self.release)
            self.assertEqual(res.status, pkg.NO_EVIDENCE, str(c)[:60])
            self.assertEqual(res.documents, ())
        self.assertEqual(self.release.store.lookups, 0)

    def test_server_ref_must_be_one_of_the_validated_differences(self):
        for ref in (dict(REF18, target_char_index=1, target_syllable="문"),
                    dict(REF18, target_syllable="앞"), dict(REF18, extra=1)):
            res = ce.retrieve_for_report(pilot_report(), [ref], APPROVED18, self.release)
            self.assertEqual(res.status, pkg.NO_EVIDENCE)
        self.assertEqual(self.release.store.lookups, 0)

    @unittest.skipUnless(os.path.exists(os.path.join(ROOT, "data", "rules", "malbom-phone-map.json")),
                         "실제 data/rules/malbom-phone-map.json 없음 (이 저장소 스냅샷에는 빠져 있다)")
    def test_repo_adapter_selftest_still_passes(self):
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(malbom_adapter.selftest(), 0)


if __name__ == "__main__":
    unittest.main()
