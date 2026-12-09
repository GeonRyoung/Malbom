from urllib.parse import urlsplit

import pytest
from fastapi.testclient import TestClient

from app import analysis_worker
from app.analysis import ai, rag
from app.analysis.citations import visible_assessment, visible_summary
from app.analysis.practice_notes import practice_notes
from app.analysis.pronunciation import PHONES
from app.analysis.syllables import syllable_context
from app.api.v1.feedback import grounded_draft, visible_explanation
from app.coach.phone_review import answer


@pytest.mark.parametrize(
    "word,position,target,observed",
    [("영남대학교", 1, "nn", "mm"), ("코나대학교", 0, "kh", "k0"), ("코나대학교", 0, "oo", "uu")],
)
def test_sound_class_alone_is_not_evidence(word, position, target, observed, monkeypatch):
    monkeypatch.setattr("app.analysis.target_reference.lookup", lambda term: None)
    segment = {
        "segmentId": "s1",
        "operation": "substitution",
        "targetPhoneId": PHONES.index(target),
        "observedPhoneId": PHONES.index(observed),
        "charStart": position,
        "charEnd": position + 1,
        "syllableContext": {"word": word, "target": word[position]},
        "confidence": 0.92,
    }
    result = grounded_draft(
        {
            "displayText": word,
            "observedPhoneIds": [segment["observedPhoneId"]],
            "segments": [segment],
        }
    )
    (sentence,) = result["sentences"]
    assert word in sentence["text"] and "인식됐어요" in sentence["text"]
    assert sentence["verification"] == "observed_comparison"
    assert sentence["quotes"] == sentence["evidenceIds"] == result["evidence"] == []


def test_saved_definition_quotes_are_removed_but_comparisons_and_dictionary_remain():
    definition = {
        "chunk_id": "malbom:pronunciation:target:2:kh",
        "text": "‘ㅋ’은 한국어의 자음이에요.",
        "display_policy": "paraphrase_only",
    }
    dictionary = {"chunk_id": "malbom:pronunciation:target:krdict:1:코", "text": "사전 발음"}
    original = {
        "evidence": [definition, dictionary],
        "sentences": [
            {
                "text": "목표 소리와 다르게 인식됐어요. " + definition["text"],
                "evidenceIds": [definition["chunk_id"]],
                "verification": "grounded_comparison",
            },
            {
                "text": "비교 결과",
                "quotes": [
                    {"evidenceId": e["chunk_id"], "text": e["text"]}
                    for e in (definition, dictionary)
                ],
                "evidenceIds": [definition["chunk_id"], dictionary["chunk_id"]],
                "verification": "grounded_comparison",
            },
        ],
    }
    visible = visible_explanation(original)
    first, mixed = visible["sentences"]
    assert first["text"] == "목표 소리와 다르게 인식됐어요."
    assert first["verification"] == "observed_comparison" and first["evidenceIds"] == []
    assert visible["evidence"] == [dictionary] and mixed["evidenceIds"] == [dictionary["chunk_id"]]
    assert mixed["quotes"] == [{"evidenceId": dictionary["chunk_id"], "text": dictionary["text"]}]
    assert mixed["verification"] == "grounded_comparison"
    assert (
        original["evidence"][0] == definition
        and definition["text"] in original["sentences"][0]["text"]
    )


def test_saved_dictionary_citations_only_hide_readings_that_repeat_the_spelling():
    echo = {
        "chunk_id": "malbom:pronunciation:target:krdict:1:반가워",
        "text": "사전에서 확인한 ‘반가워’의 발음은 [반가워]예요.",
        "title": "한국어기초사전 · 반갑다",
        "display_policy": "paraphrase_only",
    }
    useful = rag.dictionary_forms("국물", "궁물") + rag.dictionary_forms("회사", "회사")
    assert len(useful) == 2
    sources = [echo, *useful]
    ids = [e["chunk_id"] for e in sources]
    lead = "‘반가워’의 ‘반’에서 다른 소리가 인식됐어요."
    saved = {
        "evidence": sources,
        "sentences": [
            {
                "text": lead + " " + echo["text"],
                "evidenceIds": ids,
                "quotes": [
                    {"evidenceId": key, "text": e["text"]}
                    for key, e in zip(ids, sources, strict=True)
                ],
                "verification": "grounded_comparison",
            }
        ],
    }
    cleaned = visible_explanation(saved)
    assert cleaned["evidence"] == useful
    row = cleaned["sentences"][0]
    assert row["text"] == lead and row["evidenceIds"] == ids[1:]
    assert [q["text"] for q in row["quotes"]] == [e["text"] for e in useful]
    assessment = visible_assessment(
        {
            "evidence": sources,
            "segments": [{"evidenceIds": ids}],
            "practiceNotes": [
                {
                    "evidenceIds": ids[:1],
                    "decision": "different",
                    "explanation": lead + " " + echo["text"],
                }
            ],
        }
    )
    assert assessment["evidence"] == useful and assessment["segments"][0]["evidenceIds"] == ids[1:]
    assert assessment["practiceNotes"] == [
        {"evidenceIds": [], "decision": "different", "explanation": lead}
    ]
    old_card = {
        "title": "‘반’ · 국립국어원 한국어기초사전",
        "message": lead + " ‘반가워’의 사전 발음은 [반가워]예요.",
    }
    assert visible_summary({"feedbackCards": [old_card]})["feedbackCards"] == [
        {"title": "‘반’ · 음소 비교", "message": lead}
    ]


def test_missing_coda_with_dictionary_keeps_team_note_on_hold(monkeypatch):
    monkeypatch.setenv("MALBOM_COACH_UNREVIEWED_NOTES", "1")
    context = syllable_context("밥", 0, 0, 1, "밥")
    event = rag.PhoneEvent(
        segment_id="s2",
        operation="deletion",
        reference_index=2,
        predicted_index=None,
        char_start=0,
        word_start=0,
        word_end=1,
        surface="밥",
    )
    query = rag.EvidenceQuery(
        rule_ids=[],
        context={
            "text": "밥",
            "target": ["p0", "aa", "pf"],
            "prediction": ["p0", "aa"],
            "events": [],
            "syllables": [{**context, "events": [event]}],
        },
    )
    evidence = rag.evidence(query)["s2"]
    note, dictionary = evidence
    assert (note["source_id"], note["chunk_id"], dictionary["kind"]) == (
        "malbom-team-note",
        "malbom:pronunciation:8-coda-stop",
        "dictionary",
    )
    segment = {
        "segmentId": "s2",
        "operation": "deletion",
        "targetPhoneId": PHONES.index("pf"),
        "observedPhoneId": None,
        "charStart": 0,
        "charEnd": 1,
        "confidence": 0.95,
        "syllableContext": context,
        "evidenceIds": [e["chunk_id"] for e in evidence],
        "message": "목표 받침에 대응하는 음소가 인식되지 않았어요.",
    }
    result = {
        "displayText": "밥",
        "summary": "음소 비교",
        "observedPhoneIds": [8, 19],
        "evidence": evidence,
        "segments": [segment],
    }
    (row,) = practice_notes(result)
    assert row["decision"] == "hold"
    assert note["text"] in row["explanation"] and "전문가 검수 전" in row["explanation"]
    card = analysis_worker.comparison_cards(result)[1]
    assert note["title"] in card["title"] and note["text"] in card["message"]
    assert len(card["message"]) <= 200


def test_comparison_quotes_only_displayable_evidence(monkeypatch):
    monkeypatch.setenv("EXPLANATION_MODEL", "unused-for-shared-feedback")
    ids = ["malbom:pronunciation:test", "rule-card", "restricted", "private"]
    policies = ["paraphrase_only", "verbatim", "paraphrase_only", "internal_only"]
    evidence = [
        {
            "chunk_id": key,
            "source_id": "source",
            "display_policy": policy,
            "text": key + " 근거",
            "url": "https://example.org/rule",
            "license": "license",
        }
        for key, policy in zip(ids, policies, strict=True)
    ]
    assessment = {
        "evidence": evidence,
        "segments": [
            {
                "segmentId": "s0",
                "operation": "substitution",
                "targetPhoneId": 3,
                "observedPhoneId": 8,
                "evidenceIds": ids,
            }
        ],
    }
    draft = grounded_draft(assessment)
    sentence = draft["sentences"][0]
    assert draft["generator"] == "comparison"
    assert sentence["evidenceIds"] == ids[:3]
    assert sentence["quotes"] == [
        {"evidenceId": e["chunk_id"], "text": e["text"]} for e in evidence[:2]
    ]
    assert all(q["text"] not in sentence["text"] for q in sentence["quotes"])
    by_id = {e["chunk_id"]: e for e in draft["evidence"]}
    assert by_id["rule-card"] == evidence[1]
    assert "text" not in by_id["restricted"] and "private" not in by_id
    assert grounded_draft(assessment, draft, {"s0"})["sentences"][0]["text"] != sentence["text"]


@pytest.mark.parametrize(
    "text,unchanged_word",
    [("만나서 반가워", "반가워"), ("만나서 반가워요", "반가워"), ("토끼가 풀을 먹어요", "토끼")],
)
def test_sentence_draft_uses_aligned_syllables_and_public_references(
    monkeypatch, text, unchanged_word
):
    def post(url, body):
        if url.endswith("/compare"):
            return ai.compare(ai.Compare.model_validate(body))
        return rag.evidence(rag.EvidenceQuery.model_validate(body))

    monkeypatch.setattr(analysis_worker, "post", post)
    phones = ai.engine().label_text("하나 둘")["phone_ids"]
    result = analysis_worker.assess(
        {"practiceText": text, "contentRevision": 1},
        {
            "modelVersion": "olkavs-g2pk2-epoch7-v1",
            "practiceDurationMs": 1400,
            "utteranceDurationMs": 1400,
            "observations": [
                {"phoneId": p, "startMs": i * 70, "endMs": (i + 1) * 70, "confidence": 0.9}
                for i, p in enumerate(phones)
            ],
        },
    )
    differences = [s for s in result["segments"] if s["operation"] != "match"]
    if text == "만나서 반가워요":
        assert len(differences) == 11
    draft = grounded_draft(result)
    assert len(draft["sentences"]) == len({s["charStart"] for s in differences})
    assert not draft["omittedSentenceIds"]
    assert draft["decision"] == result["decision"]
    assert not any(
        f"‘{unchanged_word}’의 발음은 [{unchanged_word}]" in e["text"] for e in draft["evidence"]
    )
    assert any(s["verification"] == "observed_comparison" for s in draft["sentences"])
    for sentence in draft["sentences"]:
        assert sentence["practice"]
        if sentence["evidenceIds"]:
            assert sentence["quotes"] and sentence["verification"] == "grounded_comparison"
        else:
            assert not sentence["quotes"] and sentence["verification"] == "observed_comparison"
    # Older stored assessments have a location cue but no structured syllable context.
    for s in result["segments"]:
        s.pop("syllableContext", None)
    assert grounded_draft(result) == draft
    assert not grounded_draft({**result, "inputQuality": "flagged"})["sentences"]
    assert not grounded_draft({**result, "observedPhoneIds": []})["sentences"]
    for s in result["segments"]:
        if s["observedPhoneId"] is not None:
            s["confidence"] = 0.2
    assert not grounded_draft(result)["sentences"]


@pytest.mark.parametrize("gap,expected", [(" ", True), ("  ", True), (", ", False), ("\n", False)])
def test_connected_speech_requires_adjacent_words(gap, expected):
    text = "주식" + gap + "노하우"
    event = {
        "segment_id": "s4",
        "operation": "substitution",
        "reference_index": 4,
        "predicted_index": 4,
        "char_start": 1,
        "word_start": 0,
        "word_end": 2,
        "surface": "주싱",
    }
    target = ["c0", "uu", "s0", "ii", "ng", "nn", "oo"]
    prediction = [*target[:4], "kf", *target[5:]]
    group = {**syllable_context(text, 1, 0, 2, "주싱"), "events": [event]}
    query = rag.EvidenceQuery(
        rule_ids=[],
        context={
            "text": text,
            "target": target,
            "prediction": prediction,
            "events": [],
            "syllables": [group],
        },
    )
    hits = rag.evidence(query).get("s4", [])
    assert bool(hits) is expected
    if expected:
        (hit,) = hits
        assert hit["kind"] == "conditional_rule"
        snapshot = {"chunk": hit["chunk_id"], "excerpt": hit["text"], "source": hit["title"]}
        assert answer("어떤 근거로 판단했나요?", snapshot) == (hit["text"], hit["title"])
    query.context.syllables[0].word = "다른말"
    assert rag.evidence(query) == {}


@pytest.mark.parametrize(
    ("text", "expected", "observed", "article"),
    [
        ("찬 국물이 남았다", "ng", "kf", 18),
        ("오늘 앞마당을 걸어요", "mf", "pf", 18),
        ("식당에 가요", "tt", "t0", 23),
        ("설날에는 쉬어요", "rr", "nn", 20),
        ("강물이 깊어요", "ng", "kf", None),
        ("국물이 남아요", "ng", "ng", None),
        ("오늘 바다 앞에 서요", "p0", "mm", "krdict:26497:바다"),
    ],
)
def test_retrieve_for_sentence(monkeypatch, text, expected, observed, article):
    monkeypatch.setenv("ANALYSIS_SERVICE_KEY", "test-context")
    clients = {"ai": TestClient(ai.app), "rag": TestClient(rag.app)}

    def post(url, body):
        endpoint = urlsplit(url)
        response = clients[endpoint.hostname].post(
            endpoint.path, json=body, headers={"Authorization": "Bearer test-context"}
        )
        response.raise_for_status()
        return response.json()

    monkeypatch.setattr(analysis_worker, "post", post)
    phones = ai.engine().label_text(text)["phone_ids"].copy()
    phones[phones.index(PHONES.index(expected))] = PHONES.index(observed)
    duration = max(1000, 50 * len(phones))
    payload = {
        "modelVersion": "olkavs-g2pk2-epoch7-v1",
        "practiceDurationMs": duration,
        "utteranceDurationMs": duration,
        "observations": [
            {"phoneId": phone, "startMs": i * 50, "endMs": (i + 1) * 50, "confidence": 0.95}
            for i, phone in enumerate(phones)
        ],
    }
    result = analysis_worker.assess({"practiceText": text, "contentRevision": 1}, payload)
    ids = [key for segment in result["segments"] for key in segment["evidenceIds"]]
    assert ids == ([f"malbom:pronunciation:{article}"] if article else [])
    cards = analysis_worker.comparison_cards(result)
    assert len(cards) == (2 if article else 1)
    if article:
        monkeypatch.delenv("EXPLANATION_MODEL", raising=False)
        draft = grounded_draft(result)
        if isinstance(article, int):
            assert draft["sentences"][0]["quotes"] == [
                {"evidenceId": ids[0], "text": result["evidence"][0]["text"]}
            ]
            assert draft["sentences"][0]["evidenceIds"] == ids
            assert f"제{article}항" in cards[1]["title"]
            assert result["evidence"][0]["url"].startswith("https://www.korean.go.kr/")
        else:
            sentence = draft["sentences"][0]
            assert sentence["verification"] == "observed_comparison"
            assert sentence["quotes"] == draft["evidence"] == sentence["evidenceIds"] == []
            assert "음소 비교" in cards[1]["title"] and "[바다]" not in cards[1]["message"]

        payload["qualitySignals"] = {
            "captureVersion": "local-quality-v1",
            "flags": ["noise_detected"],
        }
        noisy = analysis_worker.assess({"practiceText": text, "contentRevision": 1}, payload)
        assert not noisy["evidence"]
        assert noisy["decisionReason"] == "input_quality"


@pytest.mark.parametrize(
    "text,variant,source",
    [
        ("회사 바다", "훼사", "krdict:31668:훼사"),
        ("맛있다 바다", "마딛따", "15"),
    ],
)
def test_allowed_word_and_unrelated_difference(monkeypatch, text, variant, source):
    def post(url, body):
        if url.endswith("/compare"):
            return ai.compare(ai.Compare.model_validate(body))
        return rag.evidence(rag.EvidenceQuery.model_validate(body))

    monkeypatch.setattr(analysis_worker, "post", post)
    ref = ai.engine().label_text(text)
    word = ref["variants"][0]
    phones = word["ids"][word["forms"].index(variant)] + ref["phone_ids"][word["end"] :]
    phones[len(phones) - 4] = PHONES.index("mm")  # 바다 -> 마다
    payload = {
        "modelVersion": "olkavs-g2pk2-epoch7-v1",
        "practiceDurationMs": 1500,
        "utteranceDurationMs": 1500,
        "observations": [
            {"phoneId": p, "startMs": i * 50, "endMs": (i + 1) * 50, "confidence": 0.95}
            for i, p in enumerate(phones)
        ],
    }
    content = {"practiceText": text, "contentRevision": 1}
    result = analysis_worker.assess(content, payload)
    allowed, different = result["practiceNotes"]
    assert allowed["decision"] == "allowed" and variant in allowed["observation"]
    assert "malbom:pronunciation:" + source in allowed["evidenceIds"]
    assert (different["decision"], different["evidenceIds"]) == (
        "different",
        ["malbom:pronunciation:krdict:26497:바다"],
    )
    for note in result["practiceNotes"]:
        for key in note["evidenceIds"]:
            excerpt = next(e["text"] for e in result["evidence"] if e["chunk_id"] == key)
            assert excerpt in note["explanation"]
    monkeypatch.setattr(
        analysis_worker,
        "post",
        lambda url, body: post(url, body) if url.endswith("/compare") else {},
    )
    assert [n["decision"] for n in analysis_worker.assess(content, payload)["practiceNotes"]] == [
        "hold",
        "hold",
    ]
