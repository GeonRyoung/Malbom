import os
import unittest
from types import SimpleNamespace
from unittest import mock

from malbom_coach_evidence import phone_context
from malbom_coach_evidence.phone_context import UNREVIEWED_FLAG, background, catalog, retrieve


class PhoneContextTest(unittest.TestCase):
    def test_missing_coda_is_background_only(self):
        event = SimpleNamespace(operation="deletion", reference_index=2, predicted_index=None, char_start=0)
        hits = retrieve("밤", ["p0", "aa", "mf"], ["p0", "aa"], event)
        self.assertEqual([item["kind"] for item in hits], ["phone_inventory"])
        self.assertEqual(retrieve("밤", ["p0", "aa", "mf"], [], event), [])

    def test_extra_coda_at_end(self):
        event = SimpleNamespace(operation="insertion", reference_index=None, predicted_index=2, char_start=1)
        hits = retrieve("바", ["p0", "aa"], ["p0", "aa", "mf"], event)
        self.assertEqual([item["chunk_id"] for item in hits], ["malbom:pronunciation:8"])

    def test_same_phone_pair_across_punctuation(self):
        event = SimpleNamespace(operation="substitution", reference_index=2, predicted_index=2, char_start=0)
        self.assertEqual(retrieve("국, 물", ["k0", "uu", "ng", "mm"], ["k0", "uu", "kf", "mm"], event), [])


class UnreviewedCodaStopNoteTest(unittest.TestCase):
    def deletion(self, text, target, kept, index):
        event = SimpleNamespace(operation="deletion", reference_index=index, predicted_index=None, char_start=0)
        return retrieve(text, target, kept, event)

    def env(self, **values):
        return mock.patch.dict(os.environ, values, clear=False)

    def test_off_by_default_keeps_the_inventory_note(self):
        with self.env():
            os.environ.pop(UNREVIEWED_FLAG, None)
            hits = self.deletion("학", ["hh", "aa", "kf"], ["hh", "aa"], 2)
        self.assertEqual([item["chunk_id"] for item in hits], ["malbom:pronunciation:8"])

    def test_values_other_than_one_stay_off(self):
        for value in ("0", "", "true", "on"):
            with self.subTest(value=value), self.env(**{UNREVIEWED_FLAG: value}):
                hits = self.deletion("학", ["hh", "aa", "kf"], ["hh", "aa"], 2)
                self.assertEqual([item["kind"] for item in hits], ["phone_inventory"])

    def test_flag_replaces_the_list_for_a_missing_stop_coda(self):
        with self.env(**{UNREVIEWED_FLAG: "1"}):
            for text, target, index in (("학", ["hh", "aa", "kf"], 2), ("곧", ["kk", "oo", "tf"], 2),
                                         ("밥", ["p0", "aa", "pf"], 2)):
                with self.subTest(text=text):
                    hits = self.deletion(text, target, target[:2], index)
                    self.assertEqual(len(hits), 1)
                    note = hits[0]
                    self.assertEqual(note["chunk_id"], "malbom:pronunciation:8-coda-stop")
                    self.assertEqual(note["kind"], "articulation_note")
                    self.assertEqual(note["title"], "팀 작성 설명 · 전문가 검수 전")
                    self.assertIn("판정은 아니에요", note["text"])
                    self.assertTrue(note["source_id"] and note["url"])

    def test_flag_does_not_change_other_codas_or_insertion(self):
        inventory = background(catalog(), "mf")
        with self.env(**{UNREVIEWED_FLAG: "1"}):
            for phone, text in (("nf", "산"), ("ll", "달"), ("mf", "밤"), ("ng", "강")):
                with self.subTest(phone=phone):
                    hits = self.deletion(text, ["p0", "aa", phone], ["p0", "aa"], 2)
                    self.assertEqual(hits, background(catalog(), phone))
                    self.assertEqual([item["chunk_id"] for item in hits], ["malbom:pronunciation:8"])
            self.assertEqual(self.deletion("밤", ["p0", "aa", "mf"], ["p0", "aa"], 2), inventory)
            event = SimpleNamespace(operation="insertion", reference_index=None, predicted_index=2, char_start=1)
            hits = retrieve("바", ["p0", "aa"], ["p0", "aa", "kf"], event)
            self.assertEqual([item["chunk_id"] for item in hits], ["malbom:pronunciation:8"])

    def test_off_output_is_exactly_the_old_inventory_note(self):
        with self.env():
            os.environ.pop(UNREVIEWED_FLAG, None)
            for phone in ("kf", "tf", "pf"):
                hits = self.deletion("학", ["hh", "aa", phone], ["hh", "aa"], 2)
                self.assertEqual(hits, background(catalog(), phone))

    def test_public_helpers_keep_their_signatures_and_ignore_the_flag(self):
        index = catalog()
        with self.env(**{UNREVIEWED_FLAG: "1"}):
            self.assertEqual([n["kind"] for n in background(index, "kf")], ["phone_inventory"])
            self.assertEqual(phone_context.note(index, "8")["kind"], "phone_inventory")
            self.assertEqual(phone_context.note(index, "18")["kind"], "context_rule")

    def test_the_new_note_is_never_a_context_rule_and_fits_the_card(self):
        with self.env(**{UNREVIEWED_FLAG: "1"}):
            note = self.deletion("학", ["hh", "aa", "kf"], ["hh", "aa"], 2)[0]
        self.assertEqual(note["kind"], "articulation_note")
        self.assertNotIn(note["kind"], ("context_rule", "conditional_rule"))
        # WAS joins a segment message (about 30 chars) and this text into one FeedbackCard.message (limit 200).
        self.assertLessEqual(len(note["text"]), 150)
        self.assertLessEqual(30 + 1 + len(note["text"]), 200)
        for word in ("학", "곧", "밥"):
            self.assertNotIn(word, note["text"])

    def test_nothing_is_returned_without_a_prediction(self):
        with self.env(**{UNREVIEWED_FLAG: "1"}):
            event = SimpleNamespace(operation="deletion", reference_index=2, predicted_index=None, char_start=0)
            self.assertEqual(retrieve("학", ["hh", "aa", "kf"], [], event), [])
