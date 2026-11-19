import json
import unittest
from collections import Counter

from scripts.contextual_knowledge import build_catalog, corpus, load_knowledge
from scripts.contextual_review import PHONES, review_all
from scripts.test_contextual_review import query


def case(spec, observed):
    conditions = spec["conditions"]
    context = {}
    facts = []
    for key, value in conditions.items():
        if key == "fact":
            facts.append(value)
        elif key == "facts":
            facts.extend(value)
        elif key != "absentFact":
            context[key] = value[0] if isinstance(value, list) else value
    context["facts"] = facts
    left, right = context.pop("left", None), context.pop("right", None)
    q = query(spec["target"], observed, left=left, right=right, **context)
    return q, 1 if left else 0


class KnowledgeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.index = load_knowledge(True)

    def test_every_pair_has_explicit_coverage(self):
        catalog = build_catalog(self.index)
        self.assertEqual(len(catalog), 2208)
        self.assertEqual(len({r["pairKey"] for r in catalog}), 2208)
        for record in catalog:
            self.assertIn(
                record["coverageStatus"],
                ("conditional_evidence", "sequence_required", "no_evidence"),
            )
            if record["coverageStatus"] == "no_evidence":
                self.assertEqual(record["contextCases"], [])
            for rule in record["contextCases"]:
                linked = next(
                    r
                    for r in corpus()["rules"]
                    if r["conditionId"] == rule["conditionId"]
                )
                self.assertEqual(len(linked["sourceTextSha256"]), 64)
                self.assertEqual(linked["reviewStatus"], "draft")
                self.assertTrue(linked["conditions"])
                self.assertIn(
                    rule["outcomeIfConditionsMet"],
                    ("allowed", "different", "sequence_unresolved"),
                )
        self.assertEqual(
            Counter(r["coverageStatus"] for r in catalog)["sequence_required"], 92
        )

    def test_every_condition_all_observed_tokens(self):
        tested = 0
        for spec in corpus()["rules"]:
            for observed in PHONES:
                q, pos = case(spec, observed)
                report = review_all(q, self.index, True)
                pair = report["pairs"][pos]
                match = next(
                    m
                    for m in pair["knowledge"]["ruleMatches"]
                    if m["conditionId"] == spec["conditionId"]
                )
                self.assertEqual(match["status"], "applicable", spec["conditionId"])
                self.assertEqual(
                    match["outcome"],
                    "allowed" if observed in spec["allowed"] else "different",
                )
                self.assertTrue(all(c["status"] == "met" for c in match["checks"]))
                self.assertIn(
                    match["evidenceId"], {e["evidenceId"] for e in report["evidence"]}
                )
                if observed in spec["allowed"]:
                    self.assertIn(
                        pair["decision"],
                        ("target_match", "context_allowed"),
                        (spec, pair),
                    )
                tested += 1
        self.assertEqual(tested, 59 * 46)

    def test_missing_fact_does_not_become_a_verdict(self):
        for spec in corpus()["rules"]:
            for fact in (
                [spec["conditions"]["fact"]]
                if "fact" in spec["conditions"]
                else spec["conditions"].get("facts", [])
            ):
                q, pos = case(spec, spec["allowed"][0])
                q["pairs"][pos]["phoneticContext"]["facts"].remove(fact)
                pair = review_all(q, self.index, True)["pairs"][pos]
                match = next(
                    m
                    for m in pair["knowledge"]["ruleMatches"]
                    if m["conditionId"] == spec["conditionId"]
                )
                self.assertEqual(match["status"], "conditions_missing")
                self.assertEqual(match["outcome"], "not_evaluated")

    def test_all_conditions_have_boundary_negative_controls(self):
        for spec in corpus()["rules"]:
            for field in ("leftBoundary", "rightBoundary"):
                if field not in spec["conditions"]:
                    continue
                q, pos = case(spec, spec["allowed"][0])
                q["pairs"][pos]["phoneticContext"][field] = "pause"
                pair = review_all(q, self.index, True)["pairs"][pos]
                match = next(
                    m
                    for m in pair["knowledge"]["ruleMatches"]
                    if m["conditionId"] == spec["conditionId"]
                )
                self.assertEqual(match["status"], "context_mismatch")
                self.assertEqual(match["outcome"], "not_evaluated")

    def test_confidence_independent_of_evidence(self):
        q = query("kf", "ng", right="mm")
        q["pairs"][0]["confidence"] = 0.1
        p = review_all(q, self.index, True)["pairs"][0]
        self.assertEqual(p["decision"], "deferred")
        self.assertEqual(p["knowledge"]["status"], "applicable")
        self.assertTrue(p["evidenceIds"])

    def test_unknown_not_error_and_production_unreviewed(self):
        p = review_all(query("aa", "uu"), self.index, True)["pairs"][0]
        self.assertEqual(p["decision"], "deferred")
        self.assertEqual(p["knowledge"]["status"], "no_evidence")
        p = review_all(query("kf", "ng", right="mm"), load_knowledge(False))["pairs"][0]
        self.assertEqual(p["decision"], "deferred")
        self.assertEqual(p["knowledge"]["status"], "source_unreviewed")
        self.assertTrue(
            all(m["evidenceId"] is None for m in p["knowledge"]["ruleMatches"])
        )

    def test_invalid_fact_and_contradiction(self):
        for facts in [
            ["made_up"],
            ["underlying_coda_d", "underlying_coda_t"],
            ["possessive_particle_ui", "non_particle_ui"],
        ]:
            q = query("tf", "ch", right="ii", facts=facts)
            with self.assertRaises(ValueError):
                review_all(q, self.index, True)

    def test_maximum_report_is_bounded(self):
        q = query("k0", "kk", left="ll", facts=["adnominal_l_continuous"])
        # Existing services test the actual 512-input HTTP path; here measure a
        # worst-case repeated per-pair evidence payload independent of alignment.
        pair = review_all(q, self.index, True)["pairs"][1]
        self.assertLess(
            len(json.dumps(pair, ensure_ascii=False).encode()) * 1024, 8 * 1024 * 1024
        )


if __name__ == "__main__":
    unittest.main()
