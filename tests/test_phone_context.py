import unittest
from types import SimpleNamespace

from malbom_coach_evidence.phone_context import retrieve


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
