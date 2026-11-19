"""Audit all pair identities and compiled rule coverage, never example-word coverage."""

import argparse
import json
from collections import Counter
from pathlib import Path

from scripts.contextual_knowledge import build_catalog, corpus, load_knowledge
from scripts.contextual_review import DATA, PAIR_CATALOG, PHONES, rule_specs


def audit():
    specs = rule_specs()
    index = load_knowledge(True)
    records = build_catalog(index)
    implemented = {r["ruleId"] for r in specs}
    source_rules = {
        r["rule_id"]
        for line in (DATA / "chunks/nikl-spr.jsonl")
        .read_text(encoding="utf-8")
        .splitlines()
        for r in json.loads(line).get("rules", [])
    }
    return {
        "inventorySize": len(PHONES),
        "orderedPairCount": len(PAIR_CATALOG),
        "substitutionAndMatchCount": len(PHONES) ** 2,
        "gapCount": 2 * len(PHONES),
        "compiledConditionCount": len(specs),
        "compiledRuleIds": sorted(implemented),
        "notCompiledRuleIds": sorted(source_rules - implemented),
        "scope": "All ordered model phone pairs; rule coverage is partial and is not accuracy.",
        "pairs": list(PAIR_CATALOG.values()),
        "conditions": specs,
        "knowledgeVersion": index.version,
        "coverageCounts": dict(Counter(r["coverageStatus"] for r in records)),
        "conditionallyAllowedPairCount": sum(
            any(c["outcomeIfConditionsMet"] == "allowed" for c in r["contextCases"])
            for r in records
        ),
        "expertReviewedConditions": sum(
            r.get("reviewStatus") == "reviewed" for r in specs
        ),
        "sourceRuleCoverage": list(index.uncompiled.values()),
        "factDefinitions": corpus()["facts"],
        "pairKnowledge": records,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    data = audit()
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(
            json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        print(
            json.dumps(
                {
                    k: data[k]
                    for k in (
                        "orderedPairCount",
                        "compiledConditionCount",
                        "coverageCounts",
                        "expertReviewedConditions",
                    )
                }
            )
        )
    else:
        print(json.dumps(data, ensure_ascii=False, indent=2))
