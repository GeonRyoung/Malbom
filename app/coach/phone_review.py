"""Provisional phone-level reviews for ordinary practice."""

from app.analysis.pronunciation import PHONES
from app.analysis.syllables import connected_speech_note, difference_groups, matches_whole_syllable
from app.coach.scopes import handle
from app.db.learning import assessment_session

DECISIONS = {"allowed": "허용 발음", "suspected": "발음 오류 의심", "hold": "판단 보류"}


def answer(question, phone):
    if question == "어떤 소리 차이가 있었나요?":
        return (
            phone.get("observation")
            or f"치료사 검토 결과는 ‘{DECISIONS[phone['decision']]}’예요. 별도 음소 설명은 없어요."
        ), None
    if question != "어떤 근거로 판단했나요?":
        return None
    if key := phone.get("chunk"):
        from malbom_coach_evidence.phone_context import catalog, note

        index = catalog()
        article = key.removeprefix("malbom:pronunciation:")
        current = connected_speech_note() if article == "18-connected" else None
        if current is None and article in index["articles"]:
            current = note(index, article)
        if current and (current["text"], current["title"]) == (phone["excerpt"], phone["source"]):
            return current["text"], current["title"]
        return "발음 자료가 변경되어 치료사의 재검토가 필요해요.", None
    return phone["excerpt"] or "치료사가 이 항목에 별도 발음 근거를 공유하지 않았어요.", None


def candidates(db, row, item, scope):
    _, attempt, session, job = row
    if (
        scope.syllable_ref
        or not job
        or job.status != "succeeded"
        or attempt.analysis_status != "succeeded"
    ):
        return []
    data = (job.result or {}).get("assessment") or {}
    text = session.content.get("practiceText")
    if (
        not text
        or data.get("displayText") != text
        or data.get("contentRevision") != session.content.get("contentRevision")
        or not data.get("observedPhoneIds")
        or assessment_session(db, session.id)
    ):
        return []
    articles = {e["chunk_id"]: e for e in data.get("evidence", []) if e.get("chunk_id")}
    rows = []

    def append(key, label, decision, reason, article=None):
        rows.append(
            {
                "ref": handle("phone-review-v1", item.result_id, item.digest, key),
                "label": label,
                "decision": decision,
                "reason": reason,
                "source": article["title"] if article else None,
                "excerpt": article["text"] if article else None,
                "chunk": article["chunk_id"] if article else None,
            }
        )

    clean = data.get("inputQuality") != "flagged" and not data.get("qualityFlags")
    if data["observedPhoneIds"] == data.get("targetPhoneIds"):
        for variant in data.get("acceptedAlternatives", []):
            reliable = clean and data.get("decision") == "close_to_target"
            reason = f"인식된 음소열이 허용 발음 [{variant['accepted']}]과 일치해요."
            if not reliable:
                reason += " 인식 상태를 확인한 뒤 판단해 주세요."
            append(
                variant["word_index"], variant["word"], "allowed" if reliable else "hold", reason
            )

    for key, parts in difference_groups(data).items():
        located = isinstance(key, int)
        context = parts[0].get("syllableContext") or {}
        label = f"{key + 1}번째 글자 ‘{text[key]}’" if located else "음절 위치 확인 필요"
        messages = [s["message"] for s in parts if s.get("message")]
        if context:
            label += f" · {context['word']}"
            target = context["target"]
            neighbors = " ".join(
                filter(None, [context["previous"], f"〈{text[key]}〉", context["next"]])
            )
            messages.insert(
                0,
                f"‘{context['word']}’에서 목표 음절은 [{target}]예요. 주변 음절은 {neighbors}예요.",
            )
            if all(s["operation"] == "deletion" for s in parts) and matches_whole_syllable(
                target, (PHONES[s["targetPhoneId"]] for s in parts)
            ):
                messages = [
                    messages[0],
                    f"목표 음절 [{target}] 전체에 대응하는 소리가 인식되지 않았어요.",
                ]
        reason = " ".join(messages) or "음소 위치와 인식 결과를 확인해 주세요."
        refs = [
            {
                k
                for k in s.get("evidenceIds", [])
                if k in articles
                and k.startswith("malbom:pronunciation:")
                and articles[k].get("kind") in ("context_rule", "conditional_rule")
                and articles[k].get("title")
                and articles[k].get("text")
            }
            for s in parts
        ]
        common = set.intersection(*refs)
        rule = articles[sorted(common)[0]] if common else None
        suspect = (
            clean
            and located
            and rule
            and rule["kind"] == "context_rule"
            and all(s.get("confidence") is not None and s["confidence"] >= 0.5 for s in parts)
        )
        if not clean:
            reason += " 입력 품질 경고가 있어 판단을 보류해요."
        elif data.get("inputQuality") == "unknown":
            reason += " 녹음 품질 정보가 없어 원음을 확인해 주세요."
        if not suspect and clean and not rule:
            reason += " 이 차이를 판단할 근거가 충분하지 않아요."
        append(
            ["syllable", key] if located else key,
            label,
            "suspected" if suspect else "hold",
            reason,
            rule if clean else None,
        )
    return rows
