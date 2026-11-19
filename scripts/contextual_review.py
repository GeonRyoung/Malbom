"""Complete ordered phone-pair space and condition retrieval. No word lookup."""

import itertools
import math
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"
SOURCE_URL = "https://korean.go.kr/kornorms/m/m_regltn.do?regltn_code=0002"
ONSETS = [
    "k0",
    "kk",
    "nn",
    "t0",
    "tt",
    "rr",
    "mm",
    "p0",
    "pp",
    "s0",
    "ss",
    "c0",
    "cc",
    "ch",
    "kh",
    "th",
    "ph",
    "h0",
]
VOWELS = [
    "aa",
    "qq",
    "ya",
    "yq",
    "vv",
    "ee",
    "yv",
    "ye",
    "oo",
    "wa",
    "wq",
    "wo",
    "yo",
    "uu",
    "wv",
    "we",
    "wi",
    "yu",
    "xx",
    "xi",
    "ii",
]
CODAS = ["kf", "nf", "tf", "ll", "mf", "pf", "ng"]
PHONES = ONSETS + VOWELS + CODAS
SLOT_TOKENS = {"onset": set(ONSETS), "vowel": set(VOWELS), "coda": set(CODAS)}
SLOTS = {p: slot for slot, phones in SLOT_TOKENS.items() for p in phones}
BOUNDARIES = {"same_syllable", "syllable", "word", "pause", "unknown"}
MIN_CONFIDENCE = 0.6


def pair_key(target, observed):
    return f"{target or '∅'}>{observed or '∅'}"


def pair_catalog():
    return {
        pair_key(a, b): {
            "target": a,
            "observed": b,
            "relation": "insertion"
            if a is None
            else "deletion"
            if b is None
            else "match"
            if a == b
            else "substitution",
            "targetSlot": SLOTS.get(a),
            "observedSlot": SLOTS.get(b),
        }
        for a, b in itertools.product([None, *PHONES], repeat=2)
        if a is not None or b is not None
    }


PAIR_CATALOG = pair_catalog()


def rule_specs():
    from scripts.contextual_knowledge import corpus

    return corpus()["rules"]


def load_index(experimental=False):
    from scripts.contextual_knowledge import load_knowledge

    return load_knowledge(experimental)


def check_conditions(rule, context):
    from scripts.contextual_knowledge import condition_checks

    status, checks = condition_checks(rule, context)
    return status == "applicable", (
        [c["field"] for c in checks if c["status"] == "missing"]
        if status == "conditions_missing"
        else []
    )


def review_all(query, index, experimental=False):
    from scripts.contextual_knowledge import corpus

    known_facts = set(corpus()["facts"])
    pairs = query.get("pairs")
    if (
        query.get("schemaVersion") != "2"
        or not isinstance(pairs, list)
        or not 0 < len(pairs) <= 1024
    ):
        raise ValueError("Version 2 bounded request required")
    source = query.get("referenceSource")
    if source not in {"provided", "confirmed_transcript", "asr_hypothesis", "none"}:
        raise ValueError("Reference provenance required")
    ids, evidence, results = set(), {}, []
    targets = [p["target"] for p in pairs if p["target"] is not None]
    if source == "none" and targets:
        raise ValueError("Unreferenced speech cannot contain targets")
    ti = oi = 0
    for pos, pair in enumerate(pairs):
        key = pair_key(pair["target"], pair["observed"])
        entry = PAIR_CATALOG.get(key)
        if (
            not entry
            or pair["pairId"] in ids
            or pair["pairId"] != f"p{pos + 1}"
            or pair["operation"] != entry["relation"]
        ):
            raise ValueError("Invalid pair")
        ids.add(pair["pairId"])
        if pair.get("targetIndex") != (
            ti if pair["target"] is not None else None
        ) or pair.get("observedIndex") != (
            oi if pair["observed"] is not None else None
        ):
            raise ValueError("Invalid indices")
        confidence = pair.get("confidence")
        if confidence is not None and (
            type(confidence) not in (int, float)
            or not math.isfinite(confidence)
            or not 0 <= confidence <= 1
        ):
            raise ValueError("Invalid confidence")
        if type(pair["uncertain"]) is not bool:
            raise ValueError("Invalid uncertainty")
        context = pair.get("phoneticContext")
        if context:
            facts = context.get("facts", [])
            if (
                not isinstance(facts, list)
                or len(facts) > 20
                or any(not isinstance(f, str) or f not in known_facts for f in facts)
                or len(set(facts)) != len(facts)
                or {"underlying_coda_d", "underlying_coda_t"} <= set(facts)
                or {"possessive_particle_ui", "non_particle_ui"} <= set(facts)
            ):
                raise ValueError("Invalid or contradictory confirmed facts")
        if context and (
            context.get("onset") not in [None, "unknown", *ONSETS]
            or type(context.get("reliable")) is not bool
        ):
            raise ValueError("Invalid phonetic context")
        if context and (
            pair["target"] is None
            or context.get("slot") != SLOTS[pair["target"]]
            or context.get("left") != (targets[ti - 1] if ti else None)
            or context.get("right")
            != (targets[ti + 1] if ti + 1 < len(targets) else None)
            or context.get("leftBoundary") not in BOUNDARIES
            or context.get("rightBoundary") not in BOUNDARIES
        ):
            raise ValueError("Context disagrees with sequence")
        result = {
            **pair,
            "pairKey": key,
            "decision": "deferred",
            "reasonCode": "no_applicable_rule",
            "reason": "이 음소 쌍에 적용할 근거가 부족합니다.",
            "evidenceIds": [],
            "missingConditions": [],
        }
        result["reason"] = "이 음소 쌍과 조건에 적용할 근거가 부족합니다."
        applicable, pending = [], []
        for rule in index.get(pair["target"], []):
            if not experimental and rule["evidence"]["reviewStatus"] != "reviewed":
                continue
            applies, missing = check_conditions(rule, context or {})
            if applies:
                applicable.append(rule)
            elif missing:
                pending.append((rule, missing))
        for rule in applicable + [r for r, _ in pending]:
            e = rule["evidence"]
            evidence[e["evidenceId"]] = e
            if e["evidenceId"] not in result["evidenceIds"]:
                result["evidenceIds"].append(e["evidenceId"])
        result["missingConditions"] = sorted(
            {x for _, missing in pending for x in missing}
        )
        from scripts.contextual_knowledge import retrieve_pair

        result["knowledge"] = retrieve_pair(
            pair["target"], pair["observed"], context, index, experimental
        )
        # Keep retrieved but inapplicable source summaries separate from applied evidence.
        for rule in index.get(pair["target"], []):
            if experimental or rule["evidence"]["reviewStatus"] == "reviewed":
                evidence[rule["evidence"]["evidenceId"]] = rule["evidence"]
        # Unconfirmed alternative conditions with the same expected set cannot
        # overturn an already applicable rule. Different outcomes still block.
        blocking_pending = [
            r
            for r, _ in pending
            if not applicable
            or set(r["allowed"]) not in [set(a["allowed"]) for a in applicable]
        ]
        neighbours = pairs[max(0, pos - 1) : pos + 2]
        if source in {"none", "asr_hypothesis"}:
            result.update(
                reasonCode="reference_unconfirmed",
                reason="목표 발화가 없거나 자동 전사 가설입니다. 기준 발화를 확인하기 전에는 오류를 판정하지 않습니다.",
            )
        elif (
            pair["uncertain"]
            or (context and not context.get("reliable", False))
            or confidence is not None
            and confidence < MIN_CONFIDENCE
        ):
            result.update(
                reasonCode="recognition_uncertain",
                reason="인식 또는 정렬이 불확실하여 판단을 보류합니다.",
            )
        elif pair["operation"] in {"insertion", "deletion"} or (
            pair["operation"] == "substitution"
            and any(p["operation"] in {"insertion", "deletion"} for p in neighbours)
        ):
            result.update(
                reasonCode="sequence_alignment_required",
                reason="추가·누락 또는 인접 정렬 변화입니다. 다중 음소 대응을 확정하기 전에는 오류로 판정하지 않습니다.",
            )
        elif blocking_pending:
            result.update(
                reasonCode="context_missing",
                reason="후보 규칙은 검색했지만 경계·형태소·연쇄 변화 조건이 확인되지 않았습니다.",
            )
        elif applicable:
            decisions = {pair["observed"] in r["allowed"] for r in applicable}
            if len(decisions) > 1:
                result.update(
                    reasonCode="rule_conflict",
                    reason="적용 규칙의 결과가 서로 달라 판단을 보류합니다.",
                )
            elif True in decisions:
                result.update(
                    decision="target_match"
                    if pair["target"] == pair["observed"]
                    else "context_allowed",
                    reasonCode="rule_satisfied",
                    reason="주변 음소와 경계 조건을 충족하는 규칙의 허용 발음입니다.",
                )
            else:
                result.update(
                    decision="practice_candidate",
                    reasonCode="rule_mismatch",
                    reason="확인된 조건에서 규칙의 예상 음소와 다릅니다. 인식 오류 가능성을 포함한 연습 후보입니다.",
                )
        elif pair["target"] == pair["observed"]:
            result.update(
                decision="target_match",
                reasonCode="token_equal",
                reason="기준 음소와 관측 토큰이 같습니다. 실제 발음 정확성을 확정하지 않습니다.",
            )
        if result["evidenceIds"] and experimental:
            result["reason"] += " 초안 규칙을 포함한 실험 결과입니다."
        results.append(result)
        ti += pair["target"] is not None
        oi += pair["observed"] is not None
    counts = {
        key: sum(p["decision"] == key for p in results)
        for key in ("target_match", "context_allowed", "practice_candidate", "deferred")
    }
    return {
        **query,
        "pairs": results,
        "evidence": list(evidence.values()),
        "counts": counts,
        "experimental": experimental,
        "notice": "낱말 목록 없이 전체 음소 쌍과 조건을 검토합니다. 미확인 기준·조건 및 미지원 규칙은 보류하며 실제 오류를 확정하지 않습니다.",
    }
