"""특수교육 교육과정 고시의 발음·말하기 관련 성취기준과 교수·학습 유의점으로 청크를 만든다.

입력  data/source/ncic-spec-ed-2022-excerpts.json   원문 발췌 (원본 PDF와 verify_ncic_excerpts.py로 대조)
출력  data/chunks/ncic-spec-ed-2022.jsonl            청크 (chunk_role = standard | guideline)

청크의 text는 발췌의 글자를 그대로 이어 붙인 것이다. 바꿔 쓰거나 요약하지 않는다.
검색용 문장(search_text)과 주제 태그만 이 프로젝트에서 덧붙인다.

실행:  python scripts/build_curriculum_chunks.py
"""
from __future__ import annotations

import io
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXC = ROOT / "data" / "source" / "ncic-spec-ed-2022-excerpts.json"
OUT = ROOT / "data" / "chunks" / "ncic-spec-ed-2022.jsonl"
SCHEMA_VERSION = "0.3"

TOPIC_KO = {
    "pronunciation": "발음", "letter_sound": "한글 자모의 이름과 소릿값", "sound_spelling": "소리와 표기",
    "prosody": "억양·어조·말의 속도", "recitation": "낭송", "paralinguistic": "준언어적 표현",
    "dictionary_pronunciation": "국어사전의 발음 정보", "phonology": "음운 체계", "spelling": "표기",
    "sound_change": "음운 변동", "self_monitoring": "자신의 발음 성찰과 개선", "teacher_speech": "교사의 구어 제공",
    "clear_pronunciation": "명료한 발음", "encouragement": "격려", "reading_aloud": "소리 내어 읽기",
    "speech_rate": "말 속도", "visual_aids": "시각 보조 자료", "assessment": "평가",
}


def build() -> list[dict]:
    data = json.loads(EXC.read_text(encoding="utf-8"))
    meta, chunks = data["_meta"], []
    for it in data["items"]:
        std = " ".join(s["text"] for s in it["segments"] if s["label"] == "standard")
        com = " ".join(s["text"] for s in it["segments"] if s["label"] == "commentary")
        gui = " ".join(s["text"] for s in it["segments"] if s["label"] == "guideline")
        pages = sorted({s["pdf_page"] for s in it["segments"]})
        if it["kind"] == "standard":
            text = f"[{it['code']}] {std}" + (f"\n\n(성취기준 해설) {com}" if com else "")
            cite = f"특수교육 교육과정 {it['subject']} [{it['code']}]"
            role, head = "standard", f"[성취기준] {it['code']}"
        else:
            text, cite = gui, f"특수교육 교육과정 {it['subject']} 교수·학습 유의점 (PDF {pages[0]}쪽)"
            role, head = "guideline", "[교수·학습 유의점]"
        topics_ko = ", ".join(TOPIC_KO[t] for t in it["topics"])
        search_text = "\n".join([
            f"[교육과정] {it['subject']} · {it['band']} · {it['section']}",
            head,
            f"[주제] {topics_ko}",
            "[본문]",
            text,
        ])
        chunk = {
            "chunk_id": f"{meta['source_id']}:{it['id']}",
            "parent_id": None,
            "source_id": meta["source_id"],
            "chunk_role": role,
            "locator": {"document": meta["document"], "subject": it["subject"], "band": it["band"], "section": it["section"],
                        "pdf_pages": pages, "code": it["code"]},
            "cite_label": cite,
            "rule_ids": [], "rules": [],
            "phenomena": ["none"], "requires": [], "target_phonemes": [],
            "conditions": [], "has_exception": False, "exceptions": [], "examples": [],
            "error_origins": [],
            "topics": it["topics"],
            "audience": it["audience"],
            "related_codes": it.get("related_codes", []),
            "usage": it.get("usage", "retrieve"),
            "note": it.get("note"),
            "text": text,
            "search_text": search_text,
            "review_status": "draft",
            "schema_version": SCHEMA_VERSION,
        }
        chunks.append(chunk)
    return chunks


def main() -> int:
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    chunks = build()
    errors = []
    ids = [c["chunk_id"] for c in chunks]
    if len(ids) != len(set(ids)):
        errors.append("chunk_id 중복")
    for c in chunks:
        if not c["text"].strip():
            errors.append(f"{c['chunk_id']}: 본문이 비어 있음")
        if c["chunk_role"] == "standard" and c["locator"]["code"] is None:
            errors.append(f"{c['chunk_id']}: 성취기준인데 코드 없음")
        bad = [t for t in c["topics"] if t not in TOPIC_KO]
        if bad:
            errors.append(f"{c['chunk_id']}: 알 수 없는 주제 태그 {bad}")
    if errors:
        print("실패:", *errors, sep="\n  ")
        return 1
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8", newline="\n") as f:
        for c in chunks:
            f.write(json.dumps(c, ensure_ascii=False) + "\n")
    n_std = sum(c["chunk_role"] == "standard" for c in chunks)
    print(f"청크 {len(chunks)}개 (성취기준 {n_std}, 교수·학습 유의점 {len(chunks) - n_std}) → {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
