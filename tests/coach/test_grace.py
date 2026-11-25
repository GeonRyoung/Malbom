import json
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import Mock

from app.coach.coach_graph import Citation, CoachRequest, GuardianCoach, Principal, Scope, Share
from app.coach.evidence_retriever import EvidenceStore, ReleaseManifest, retrieve_evidence
from app.coach.grace_bridge import grace_lookup


class GraceIntegrationTests(unittest.TestCase):
    def setUp(self):
        grace = Path(__file__).with_name("data")
        self.report = json.loads((grace / "synthetic_cases.json").read_text(encoding="utf-8"))[
            "difference"
        ]
        self.store = EvidenceStore.from_json_file(str(grace / "synthetic_evidence.json"))

        def release(path):
            return ReleaseManifest.from_mapping(
                json.loads((grace / path).read_text(encoding="utf-8")), stages=("stage_1",)
            )

        self.release, self.empty = (
            release("synthetic_release_enabled.json"),
            release("synthetic_release_empty.json"),
        )
        self.repo = Mock(return_value=self.report)
        self.snapshots = Mock(return_value=(self.store, self.release))
        self.select = Mock(return_value='{"choice":"c1"}')
        self.citation = Citation("SYN-EV-001", "v1", "s1")
        self.share = Share(
            "guardianA",
            Scope("resultA", "revA", "refA", "demo-02", 1, "무", "SYN_PROBLEM_A"),
            "SYLLABLE_DIFFERENCE",
            True,
            True,
            True,
            frozenset((self.citation,)),
        )
        self.resolve = Mock(return_value=self.share)
        self.coach = GuardianCoach(
            self.resolve, grace_lookup(self.repo, self.snapshots, retrieve_evidence), self.select
        )

    def response(self):
        return self.coach.run(Principal("guardianA", "guardian"), CoachRequest("resultA", "refA"))

    def test_real_retriever_preserves_max_offset_and_sentence(self):
        response = self.response()
        self.assertEqual(
            (response.status, response.target_char_index, response.target_syllable),
            ("approved_detail", 1, "무"),
        )
        self.assertEqual(response.citations, (self.citation,))
        self.assertEqual(response.detail, "[합성 예시] 승인된 테스트 문장 1입니다.")

    def test_live_empty_release_and_sentence_mismatch(self):
        self.snapshots.side_effect = [(self.store, self.release), (self.store, self.empty)]
        self.assertEqual(self.response().status, "card_only")
        self.select.assert_called_once()
        self.select.reset_mock()
        self.snapshots.side_effect = None
        self.resolve.return_value = replace(
            self.share, allowed=frozenset((replace(self.citation, sentence_id="s2"),))
        )
        self.assertEqual(self.response().status, "card_only")
        self.select.assert_not_called()

    def test_asr_or_wrong_offset_never_reaches_release(self):
        self.repo.return_value = dict(self.report, assessment_source="asr_only")
        self.assertEqual(self.response().status, "card_only")
        self.repo.return_value = self.report
        self.resolve.return_value = replace(
            self.share, scope=replace(self.share.scope, target_char_index=0)
        )
        self.assertEqual(self.response().status, "card_only")
        self.snapshots.assert_not_called()
        self.select.assert_not_called()
