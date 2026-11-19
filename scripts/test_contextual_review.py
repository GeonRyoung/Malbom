import copy
import unittest

from scripts.contextual_review import (
    PAIR_CATALOG,
    PHONES,
    SLOTS,
    load_index,
    review_all,
)


def query(target, observed, left=None, right=None, **facts):
    targets = (
        ([left] if left else [])
        + ([target] if target else [])
        + ([right] if right else [])
    )
    (
        ([left] if left else [])
        + ([observed] if observed else [])
        + ([right] if right else [])
    )
    pairs = []
    ti = oi = 0
    entries = (
        ([(left, left)] if left else [])
        + [(target, observed)]
        + ([(right, right)] if right else [])
    )
    for a, b in entries:
        c = (
            None
            if a is None
            else {
                "slot": SLOTS[a],
                "left": targets[ti - 1] if ti else None,
                "right": targets[ti + 1] if ti + 1 < len(targets) else None,
                "leftBoundary": "syllable",
                "rightBoundary": "syllable",
                "onset": "unknown",
                "syllablePosition": "unknown",
                "facts": [],
                "reliable": True,
            }
        )
        if a == target and c:
            c.update(facts)
        pairs.append(
            {
                "pairId": f"p{len(pairs) + 1}",
                "target": a,
                "observed": b,
                "targetIndex": ti if a else None,
                "observedIndex": oi if b else None,
                "operation": "insertion"
                if a is None
                else "deletion"
                if b is None
                else "match"
                if a == b
                else "substitution",
                "uncertain": False,
                "confidence": 0.9,
                "context": None,
                "phoneticContext": c,
            }
        )
        ti += a is not None
        oi += b is not None
    return {
        "schemaVersion": "2",
        "referenceSource": "provided",
        "text": "",
        "referenceText": "",
        "modelVersion": "test",
        "pairs": pairs,
    }


class ReviewTest(unittest.TestCase):
    def test_complete_pair_space(self):
        self.assertEqual(len(PHONES), 46)
        self.assertEqual(len(PAIR_CATALOG), 2208)
        index = load_index(True)
        for row in PAIR_CATALOG.values():
            for source in ("provided", "asr_hypothesis"):
                q = query(row["target"], row["observed"])
                q["referenceSource"] = source
                report = review_all(q, index, True)
                self.assertEqual(len(report["pairs"]), 1)
                self.assertEqual(sum(report["counts"].values()), 1)
                self.assertEqual(
                    report["pairs"][0]["pairKey"],
                    f"{row['target'] or '∅'}>{row['observed'] or '∅'}",
                )
                if source == "asr_hypothesis":
                    self.assertEqual(report["pairs"][0]["decision"], "deferred")

    def test_general_nasalization_all_codas_and_onsets(self):
        for a, b in [("kf", "ng"), ("tf", "nf"), ("pf", "mf")]:
            for right in ["nn", "mm"]:
                for boundary in ["syllable", "word", "pause", "unknown"]:
                    q = query(a, b, right=right, rightBoundary=boundary)
                    q["text"] = "등록되지 않은 어떤 문장이든 동일"
                    result = review_all(q, load_index(True), True)["pairs"][0]
                    self.assertEqual(
                        result["decision"],
                        "context_allowed"
                        if boundary in ["syllable", "word"]
                        else "deferred",
                    )

    def test_all_right_phone_contexts(self):
        for right in PHONES:
            result = review_all(query("kf", "ng", right=right), load_index(True), True)[
                "pairs"
            ][0]
            self.assertEqual(
                result["decision"] == "context_allowed", right in ["nn", "mm"]
            )

    def test_vowel_rule_generalizes_without_words(self):
        q = query("ye", "ee", left="h0", onset="h0")
        self.assertEqual(
            review_all(q, load_index(True), True)["pairs"][1]["decision"],
            "context_allowed",
        )
        q = query("ye", "ee", left="rr", onset="rr")
        self.assertEqual(
            review_all(q, load_index(True), True)["pairs"][1]["decision"], "deferred"
        )

    def test_reference_provenance_and_confidence(self):
        for source in ["none", "asr_hypothesis"]:
            q = query(None, "nn") if source == "none" else query("nn", "nn")
            q["referenceSource"] = source
            self.assertEqual(
                review_all(q, load_index(True), True)["pairs"][0]["reasonCode"],
                "reference_unconfirmed",
            )
        q = query("kf", "ng", right="mm")
        q["pairs"][0]["confidence"] = 0.1
        self.assertEqual(
            review_all(q, load_index(True), True)["pairs"][0]["reasonCode"],
            "recognition_uncertain",
        )

    def test_morphology_is_not_guessed(self):
        q = query("yv", "vv", left="c0", onset="c0")
        p = review_all(q, load_index(True), True)["pairs"][1]
        self.assertIn("fact:verb_inflection", p["missingConditions"])
        self.assertEqual(p["decision"], "deferred")
        q["pairs"][1]["phoneticContext"]["facts"] = ["verb_inflection"]
        self.assertEqual(
            review_all(q, load_index(True), True)["pairs"][1]["decision"],
            "context_allowed",
        )

    def test_spoofed_context_and_mode(self):
        q = query("kf", "ng", right="mm")
        q["pairs"][0]["phoneticContext"]["right"] = "nn"
        with self.assertRaises(ValueError):
            review_all(q, load_index(True), True)
        q = query("kf", "ng", right="mm")
        self.assertEqual(
            review_all(q, load_index(True))["pairs"][0]["decision"], "deferred"
        )
        bad = copy.deepcopy(q)
        bad["pairs"][1]["pairId"] = "p1"
        with self.assertRaises(ValueError):
            review_all(bad, {})

    def test_liaison_requires_explicit_morphology(self):
        q = query("kf", "k0", right="aa")
        self.assertEqual(
            review_all(q, load_index(True), True)["pairs"][0]["decision"], "deferred"
        )
        q["pairs"][0]["phoneticContext"]["facts"] = ["single_coda_grammatical_liaison"]
        self.assertEqual(
            review_all(q, load_index(True), True)["pairs"][0]["decision"],
            "context_allowed",
        )


if __name__ == "__main__":
    unittest.main()
