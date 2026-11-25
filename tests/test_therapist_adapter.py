import json
from pathlib import Path
from copy import deepcopy
import unittest
from unicodedata import normalize

from scripts.therapist_adapter import CODE_TEXT, to_therapist_card

FIXTURES = json.loads(Path(__file__).with_name("synthetic_cases.json").read_text(encoding="utf-8"))


class TherapistCardTest(unittest.TestCase):
    def test_synthetic_cases_use_same_target(self):
        self.assertEqual(len({x["target_text"] for x in FIXTURES.values()}), 1)
        for case, code in {"match": "TARGET_MATCH", "difference": "SYLLABLE_DIFFERENCE",
                           "uncertain": "REVIEW_REQUIRED", "asr_only": "REVIEW_REQUIRED"}.items():
            with self.subTest(case=case):
                card = to_therapist_card(FIXTURES[case])
                self.assertEqual(card["utterance_id"], FIXTURES[case]["utterance_id"])
                self.assertEqual(card["code"], code)
                self.assertEqual(card["message"], CODE_TEXT[code])
                self.assertEqual(card["syllables"],
                    [{"target_char_index": 1, "target_syllable": "무", "code": code}]
                    if case == "difference" else [])

    def test_stable_position_order_and_no_raw_data_projection(self):
        report = deepcopy(FIXTURES["difference"])
        report["raw_transcript"] = "합성 비공개 입력"
        report["differences"].insert(0, dict(utterance_id=report["utterance_id"],
                                             target_char_index=4, target_syllable="래"))
        snapshot = deepcopy(report)
        first = to_therapist_card(report)
        self.assertEqual(report, snapshot)
        report["differences"].reverse()
        self.assertEqual(first, to_therapist_card(report))
        self.assertEqual([row["target_char_index"] for row in first["syllables"]], [1, 4])
        self.assertEqual(set(first), {"schema_version", "utterance_id", "code", "message", "syllables"})

    def test_unbound_or_bad_evidence_never_yields_a_partial_location(self):
        for bad_row in [dict(utterance_id="demo-other"), dict(target_char_index=-1),
                        dict(target_char_index=True), dict(target_char_index=1.0),
                        dict(target_char_index=20), dict(target_char_index=2, target_syllable=" "),
                        dict(target_char_index=0, target_syllable="무"), {}, None]:
            with self.subTest(bad_row=bad_row):
                report = deepcopy(FIXTURES["difference"])
                row = report["differences"][0]
                report["differences"].append(
                    dict(row, **bad_row) if bad_row is not None else None)
                card = to_therapist_card(report)
                self.assertEqual((card["code"], card["syllables"]), ("REVIEW_REQUIRED", []))

    def test_missing_or_contradictory_assessment_fails_closed(self):
        for patch in [dict(assessment="match"), dict(assessment="unknown"),
                      dict(assessment_source=None), dict(differences=[]), dict(differences=None),
                      dict(target_text=""), dict(target_text=normalize("NFD", "나무 아래"))]:
            with self.subTest(patch=patch):
                self.assertEqual(to_therapist_card(dict(FIXTURES["difference"], **patch))["code"],
                                 "REVIEW_REQUIRED")

    def test_invalid_utterance_id_is_not_echoed(self):
        for unbound in [{}, None, dict(utterance_id=""), dict(utterance_id="실제 이름 대신 가상 문자열")]:
            with self.subTest(unbound=unbound), self.assertRaises(ValueError):
                to_therapist_card(unbound)
