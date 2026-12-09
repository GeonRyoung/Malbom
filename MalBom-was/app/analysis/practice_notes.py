"""Bind practice explanations to the evidence retrieved for this observation."""

from .explanation import phrases, select_wording
from .pronunciation import PHONES
from .syllables import difference_groups, matches_whole_syllable


def practice_notes(data):
    evidence = {
        e["chunk_id"]: e
        for e in data.get("evidence", [])
        if e["chunk_id"].startswith("malbom:pronunciation:")
        and e.get("kind")
        and e.get("display_policy") == "paraphrase_only"
        and e.get("text")
        and e.get("title")
    }
    rows = []
    wording = {}

    def add(label, decision, observation, explanation, refs):
        row_id = f"n{len(rows)}"
        rows.append(
            {
                "id": row_id,
                "label": label,
                "decision": decision,
                "observation": observation,
                "explanation": explanation,
                "evidenceIds": refs,
            }
        )
        if refs:
            sentences = list(dict.fromkeys(evidence[k]["text"] for k in refs))
            grounded = " ".join(sentences)
            # Both renderings retain every condition and the same sources.
            wording[row_id] = [f"{explanation} {grounded}", f"{grounded} {explanation}"]
            rows[-1]["explanation"] = wording[row_id][0]

    if data.get("qualityFlags") or not data.get("observedPhoneIds"):
        add(
            "이번 녹음",
            "hold",
            "비교할 소리를 충분히 확인하기 어려워요.",
            "녹음 품질이나 인식된 음소가 충분하지 않아 판단을 보류했어요.",
            [],
        )
        return rows
    for variant in data.get("acceptedAlternatives", []):
        refs = [k for k in variant.get("evidenceIds", []) if k in evidence]
        add(
            variant["word"],
            "allowed" if refs else "hold",
            f"인식된 소리가 [{variant['accepted']}]와 일치해요.",
            "이 낱말에서 허용되는 발음이에요."
            if refs
            else "이 발음을 확인할 출처를 찾지 못했어요.",
            refs,
        )

    for key, parts in difference_groups(data).items():
        context = parts[0].get("syllableContext") or {}
        label = f"‘{data['displayText'][key]}’" if isinstance(key, int) else "음절 위치 확인 필요"
        if context:
            label = f"{context['word']} · {label} → [{context['target']}]"
        observations = [
            s.get("message") or (phrases(s) or ["위치를 확인하기 어려워요."])[0] for s in parts
        ]
        if (
            context
            and all(s["operation"] == "deletion" for s in parts)
            and matches_whole_syllable(
                context["target"], (PHONES[s["targetPhoneId"]] for s in parts)
            )
        ):
            observations = [
                f"목표 음절 [{context['target']}] 전체에 대응하는 소리가 인식되지 않았어요."
            ]
        refs = list(
            dict.fromkeys(k for s in parts for k in s.get("evidenceIds", []) if k in evidence)
        )
        conditional = any(evidence[k]["kind"] == "conditional_rule" for k in refs)
        articulation = any(evidence[k]["kind"] == "articulation_note" for k in refs)
        supported = (
            bool(context)
            and not conditional
            and not articulation
            and all(
                s.get("confidence") is not None
                and s["confidence"] >= 0.5
                and any(
                    k in evidence and evidence[k].get("kind") in ("context_rule", "dictionary")
                    for k in s.get("evidenceIds", [])
                )
                for s in parts
            )
        )
        if articulation:
            why = "팀 작성 설명으로, 전문가 검수 전이에요. 원음을 확인할 때까지 판단을 보류했어요."
        elif conditional:
            why = "낱말 사이를 쉬어 읽었는지에 따라 목표 발음이 달라요."
        elif supported:
            why = "이 문맥의 목표 발음과 모델이 인식한 소리가 달라요."
        else:
            why = "이 차이를 설명할 근거나 인식 정보가 충분하지 않아요."
        add(label, "different" if supported else "hold", " ".join(observations), why, refs)
    selected, _ = select_wording(wording)
    for row in rows:
        if row["id"] in selected:
            row["explanation"] = selected[row["id"]]
    return rows
