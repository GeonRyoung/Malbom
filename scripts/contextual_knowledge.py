"""Source-bound contextual knowledge; coverage is separate from pronunciation verdicts.

No word examples, embeddings, LLM completions, or invented default error rules.
The compiled conditions are project interpretations, not expert-reviewed knowledge.
"""

import hashlib
import json
from functools import lru_cache
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"
URL = "https://korean.go.kr/kornorms/m/m_regltn.do?regltn_code=0002"


@lru_cache(maxsize=1)
def corpus():
    return json.loads((DATA / "contextual/rules.json").read_text(encoding="utf-8"))


class KnowledgeIndex(dict):
    """Compatible target index, also retaining unavailable and uncompiled sources."""

    def __init__(self):
        super().__init__()
        self.all_rules = {}
        self.uncompiled = {}
        self.version = ""


def source_entries():
    return {
        r["rule_id"]: (chunk, r)
        for line in (DATA / "chunks/nikl-spr.jsonl")
        .read_text(encoding="utf-8")
        .splitlines()
        for chunk in [json.loads(line)]
        for r in chunk.get("rules", [])
    }


def evidence(chunk, rule, approved):
    return {
        "evidenceId": "condition:" + rule["rule_id"],
        "ruleId": rule["rule_id"],
        "citeLabel": chunk["cite_label"],
        "url": URL,
        "quote": rule["summary"],
        "reviewStatus": "reviewed" if approved else "draft",
        "scope": "phoneme_context",
        "sourceId": chunk["source_id"],
        "sourceChunkId": chunk["chunk_id"],
        "sourceTextSha256": hashlib.sha256(chunk["text"].encode()).hexdigest(),
        "textKind": "source_summary",
    }


def load_knowledge(experimental=False):
    from scripts.contextual_review import PHONES

    doc = corpus()
    sources = json.loads((DATA / "sources.json").read_text(encoding="utf-8"))
    entries = source_entries()
    index = KnowledgeIndex()
    index.version = doc["version"]
    compiled, condition_ids = set(), set()
    for spec in doc["rules"]:
        if spec["conditionId"] in condition_ids:
            raise ValueError("Duplicate condition ID")
        condition_ids.add(spec["conditionId"])
        chunk, rule = entries[spec["ruleId"]]
        if (
            spec["chunkId"] != chunk["chunk_id"]
            or spec["sourceId"] != chunk["source_id"]
            or spec["sourceTextSha256"]
            != hashlib.sha256(chunk["text"].encode()).hexdigest()
        ):
            raise ValueError(
                "Source changed: contextual conditions must be reviewed again"
            )
        if spec["target"] not in PHONES or not set(spec["allowed"]) <= set(PHONES):
            raise ValueError("Unknown model phone in knowledge base")
        source = sources.get(chunk["source_id"], {})
        if source.get("status") == "excluded":
            continue
        approved = bool(
            spec.get("reviewStatus") == "reviewed"
            and spec.get("reviewedBy")
            and chunk.get("review_status") == "reviewed"
            and chunk.get("reviewed_by")
            and source.get("display_policy") == "verbatim"
            and source.get("commercial_use") is True
            and source.get("license")
        )
        item = dict(
            spec,
            evidence=evidence(chunk, rule, approved),
            eligible=approved or experimental,
        )
        index.all_rules.setdefault(spec["target"], []).append(item)
        if item["eligible"]:
            index.setdefault(spec["target"], []).append(item)
        compiled.add(spec["ruleId"])
    # Account for every source rule, including rules the 46-token model cannot
    # represent (clusters, merges, insertion, duration, lexical exceptions).
    for rule_id, (chunk, rule) in entries.items():
        if (
            rule_id in compiled
            or sources.get(chunk["source_id"], {}).get("status") == "excluded"
        ):
            continue
        article = chunk["locator"]["article"]
        if article in (1, 2, 3, 4, 5, 8):
            category = "inventory_or_general_principle"
            reason = "목록·일반 원칙 자체는 특정 관측 음소의 정오 판정 근거가 아닙니다."
        elif article in (6, 7):
            category = "duration_not_represented"
            reason = (
                "장단·형태 조건이 필요하며 현재 음소 토큰만으로 판정할 수 없습니다."
            )
        elif article in (9, 10, 11, 12, 14, 29, 30):
            category = "underlying_or_sequence_required"
            reason = (
                "중화 전 받침·겹받침 또는 여러 음소의 병합·분할·첨가 대응이 필요합니다."
            )
        else:
            category = "exception_or_morphology_not_compiled"
            reason = "예외·형태·연쇄 조건의 실행 규칙이 아직 구현되지 않았습니다."
        index.uncompiled[rule_id] = {
            "ruleId": rule_id,
            "article": article,
            "category": category,
            "reason": reason,
            "citeLabel": chunk["cite_label"],
            "url": URL,
        }
    return index


def related_uncompiled(target, observed, index):
    from scripts.contextual_review import SLOTS

    slot = SLOTS.get(target)
    articles = (
        {12, 14, 29, 30}
        if target is None or observed is None
        else {9, 10, 11, 12, 14, 15, 16, 17, 18, 20, 21, 29, 30}
        if slot == "coda"
        else {12, 17, 19, 20, 21, 24, 26, 27, 28, 29, 30}
        if slot == "onset"
        else {4, 5, 6, 7, 22}
    )
    # These are explicitly related topics only, NOT retrieved proof of a verdict.
    return [
        r
        for r in index.uncompiled.values()
        if r["article"] in articles
        and r["category"] != "inventory_or_general_principle"
    ]


def condition_checks(rule, context):
    context = context or {}
    supplied = set(context.get("facts", []))
    checks = []
    opposites = {
        "underlying_coda_d": "underlying_coda_t",
        "underlying_coda_t": "underlying_coda_d",
        "possessive_particle_ui": "non_particle_ui",
        "non_particle_ui": "possessive_particle_ui",
    }
    for field, wanted in rule["conditions"].items():
        if field in ("fact", "facts"):
            for fact in [wanted] if field == "fact" else wanted:
                state = (
                    "met"
                    if fact in supplied
                    else "not_met"
                    if opposites.get(fact) in supplied
                    else "missing"
                )
                checks.append(
                    {
                        "field": "fact:" + fact,
                        "expected": "confirmed",
                        "actual": "confirmed" if fact in supplied else "unknown",
                        "status": state,
                    }
                )
        elif field == "absentFact":
            # An explicit positive assertion excludes this generic rule;
            # absence is not presented as verified morphology.
            checks.append(
                {
                    "field": "exclusion:" + wanted,
                    "expected": "not_asserted",
                    "actual": "asserted" if wanted in supplied else "not_asserted",
                    "status": "not_met" if wanted in supplied else "met",
                }
            )
        else:
            actual = context.get(field, "unknown")
            state = (
                "missing"
                if actual == "unknown"
                else "met"
                if (actual in wanted if isinstance(wanted, list) else actual == wanted)
                else "not_met"
            )
            checks.append(
                {
                    "field": field,
                    "expected": json.dumps(wanted, ensure_ascii=False),
                    "actual": json.dumps(actual, ensure_ascii=False),
                    "status": state,
                }
            )
    names = {
        "slot": "음소 위치",
        "left": "앞 기준 음소",
        "right": "뒤 기준 음소",
        "leftBoundary": "앞 경계",
        "rightBoundary": "뒤 경계",
        "onset": "해당 음절 초성",
        "syllablePosition": "단어 내 음절 위치",
    }
    for check in checks:
        field = check["field"]
        check["label"] = (
            corpus()["facts"].get(field.split(":", 1)[1], field)
            if ":" in field
            else names.get(field, field)
        )
    status = (
        "context_mismatch"
        if any(c["status"] == "not_met" for c in checks)
        else "conditions_missing"
        if any(c["status"] == "missing" for c in checks)
        else "applicable"
    )
    return status, checks


def retrieve_pair(target, observed, context, index, experimental=False):
    """Return evidence applicability independently of recognition confidence."""
    all_rules = getattr(index, "all_rules", index).get(target, [])
    matches = []
    for rule in all_rules:
        status, checks = condition_checks(rule, context)
        eligible = rule.get("eligible", True) and (
            experimental or rule["evidence"]["reviewStatus"] == "reviewed"
        )
        matches.append(
            {
                "conditionId": rule.get("conditionId", rule["ruleId"] + ":" + target),
                "ruleId": rule["ruleId"],
                "evidenceId": rule["evidence"]["evidenceId"] if eligible else None,
                "status": status if eligible else "source_unreviewed",
                "expectedPhones": rule["allowed"],
                "outcome": ("allowed" if observed in rule["allowed"] else "different")
                if status == "applicable" and eligible and observed is not None
                else "not_evaluated",
                "checks": checks,
            }
        )
    statuses = {m["status"] for m in matches}
    status = next(
        (
            s
            for s in (
                "applicable",
                "conditions_missing",
                "context_mismatch",
                "source_unreviewed",
            )
            if s in statuses
        ),
        "no_evidence",
    )
    if target is None or observed is None:
        status = "sequence_required"
    related = (
        related_uncompiled(target, observed, index)
        if isinstance(index, KnowledgeIndex)
        else []
    )
    return {
        "status": status,
        "version": getattr(index, "version", "legacy"),
        "ruleMatches": matches,
        "unimplementedRuleIds": [r["ruleId"] for r in related],
        "note": "관련 미구현 조항은 판정 근거가 아닙니다. 근거가 없다는 것은 오류라는 뜻이 아닙니다.",
    }


def build_catalog(index):
    from scripts.contextual_review import PAIR_CATALOG

    records = []
    for key, pair in PAIR_CATALOG.items():
        cases = []
        for r in index.all_rules.get(pair["target"], []):
            cases.append(
                {
                    "conditionId": r["conditionId"],
                    "ruleId": r["ruleId"],
                    "outcomeIfConditionsMet": "sequence_unresolved"
                    if pair["observed"] is None
                    else "allowed"
                    if pair["observed"] in r["allowed"]
                    else "different",
                }
            )
        gap = pair["target"] is None or pair["observed"] is None
        records.append(
            dict(
                pairKey=key,
                **pair,
                coverageStatus="sequence_required"
                if gap
                else "conditional_evidence"
                if cases
                else "no_evidence",
                contextCases=cases,
                relatedUnimplementedRuleIds=[
                    r["ruleId"]
                    for r in related_uncompiled(pair["target"], pair["observed"], index)
                ],
                identityOnly=pair["relation"] == "match",
                note="문맥 조건이 충족될 때만 적용. 목록에 없는 문맥은 미지원이며 토큰 일치는 규범 판정이 아님.",
            )
        )
    return records
