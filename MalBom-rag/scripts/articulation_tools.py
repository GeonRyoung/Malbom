"""조음 자료 항목(data/articulation/entries/*.json)을 검증하고 감수자용 시트를 만든다.

사용법
  python scripts/articulation_tools.py validate   항목을 계획표·표준 발음법 청크와 대조
  python scripts/articulation_tools.py sheet      docs/pilot-review-sheet.md 생성 (검증 통과 후)

검증하는 것
  - 필수 필드, 통제 어휘(단서 유형·근거 유형·대상·단위), 문장 길이
  - id·kind·target_phonemes 가 plan.csv 와 같다
  - 연습(drill)의 낱말·발음이 표준 발음법 청크의 원문 예시에 글자 그대로 있고, rule_id 가 그 규칙의 예시다
  - 구별(contrast)의 구성원이 target_phonemes 와 맞고, diff_subtypes 가 자질표에서 나온 값과 같다
  - 감수 전 항목이 draft / ai_assisted 이고 reviewed 가 아니다
검증하지 못하는 것
  - 조음 설명의 정확성, 단서의 효과, 최소대립쌍 낱말이 사전에 있는지 (감수자 확인)
"""
from __future__ import annotations

import csv
import io
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENTRIES = ROOT / "data" / "articulation" / "entries"
PLAN = ROOT / "data" / "articulation" / "plan.csv"
CHUNKS = ROOT / "data" / "chunks" / "nikl-spr.jsonl"
SHEET = ROOT / "docs" / "pilot-review-sheet.md"

MODALITIES = {"visual_lip", "visual_tongue", "tactile_vibration", "tactile_airflow", "visual_feedback", "auditory"}
BASIS_TYPES = {"phonetics_table", "expert_practice", "reference"}
AUDIENCE = {"early_childhood", "elementary", "secondary", "adult", "all"}
UNIT = {"phoneme", "syllable", "word", "sentence"}
KINDS = {"profile", "contrast", "drill", "deletion", "insertion"}
KIND_KO = {"profile": "조음 설명", "contrast": "음소 구별", "drill": "연습 활동", "deletion": "생략 오류", "insertion": "삽입 오류"}
DEV_SUBTYPES = {"deletion": {"coda_deletion", "onset_deletion", "glide"},
                "insertion": {"vowel_insertion", "consonant_insertion"}}
STATUS = {"draft", "in_review", "revise", "reviewed", "rejected"}
PRACTICE = {"articulation_placement", "minimal_pair", "syllable_drill", "word_drill", "sentence_drill", "rule_explanation"}
DIFF = {"phonation", "place", "manner", "nasality", "vowel_height", "vowel_backness", "vowel_rounding"}
DEV_FIELD = {"deletion": "missing", "insertion": "extra"}  # 빠지는 소리 / 끼어드는 소리를 설명하는 필드
REQUIRED = ["id", "kind", "target_phonemes", "summary", "description", "cues", "self_check", "cautions", "basis",
            "audience", "unit_level", "error_origins", "open_questions", "review"]
MAX_SUMMARY = 40  # 글자 (공백 포함). 한국어 한 줄 요약
MAX_SENTENCE = 80  # 글자. 문장당 한 가지 내용

# 자질표 (docs/metadata-schema.md 5.2, 5.3) — contrast 의 diff_subtypes 확인용
CONS = {
    "ㅂ": ("bilabial", "stop", "lax"), "ㅃ": ("bilabial", "stop", "tense"), "ㅍ": ("bilabial", "stop", "aspirated"),
    "ㅁ": ("bilabial", "nasal", "-"), "ㄷ": ("alveolar", "stop", "lax"), "ㄸ": ("alveolar", "stop", "tense"),
    "ㅌ": ("alveolar", "stop", "aspirated"), "ㅅ": ("alveolar", "fricative", "lax"), "ㅆ": ("alveolar", "fricative", "tense"),
    "ㄴ": ("alveolar", "nasal", "-"), "ㄹ": ("alveolar", "liquid", "-"), "ㅈ": ("palatal", "affricate", "lax"),
    "ㅉ": ("palatal", "affricate", "tense"), "ㅊ": ("palatal", "affricate", "aspirated"), "ㄱ": ("velar", "stop", "lax"),
    "ㄲ": ("velar", "stop", "tense"), "ㅋ": ("velar", "stop", "aspirated"), "ㅇ": ("velar", "nasal", "-"),
    "ㅎ": ("glottal", "fricative", "-"),
}
VOWELS = {
    "ㅣ": ("high", "front", False), "ㅟ": ("high", "front", True), "ㅡ": ("high", "back", False), "ㅜ": ("high", "back", True),
    "ㅔ": ("mid", "front", False), "ㅚ": ("mid", "front", True), "ㅓ": ("mid", "back", False), "ㅗ": ("mid", "back", True),
    "ㅐ": ("low", "front", False), "ㅏ": ("low", "back", False),
}


def expected_diff(members: list[str]) -> set[str]:
    """구성원들 사이에서 달라지는 자질에서 diff_subtypes 를 계산한다."""
    out: set[str] = set()
    if all(m in CONS for m in members):
        feats = [CONS[m] for m in members]
        names = ["place", "manner", "phonation"]
        for i, n in enumerate(names):
            vals = {f[i] for f in feats}
            if n == "phonation":
                vals -= {"-"}  # 비음·유음은 평음·경음·격음 분류가 없으므로 발성 유형 비교에서 제외
            if len(vals) > 1:
                out.add(n)
        if any(f[1] == "nasal" for f in feats) and any(f[1] == "stop" for f in feats):
            out = (out - {"manner"}) | {"nasality"}
    elif all(m in VOWELS for m in members):
        feats = [VOWELS[m] for m in members]
        for i, n in enumerate(["vowel_height", "vowel_backness", "vowel_rounding"]):
            if len({f[i] for f in feats}) > 1:
                out.add(n)
    return out


def sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?。])\s+", text) if s.strip()]


def load_entries() -> list[tuple[Path, dict]]:
    return [(p, json.loads(p.read_text(encoding="utf-8"))) for p in sorted(ENTRIES.glob("*.json"))]


def load_plan() -> dict[str, dict]:
    with PLAN.open(encoding="utf-8-sig") as fh:
        return {r["id"]: r for r in csv.DictReader(fh)}


def load_chunks() -> list[dict]:
    return [json.loads(l) for l in CHUNKS.read_text(encoding="utf-8").splitlines() if l.strip()]


def validate() -> int:
    plan, chunks = load_plan(), load_chunks()
    examples: dict[str, set[tuple[str, str]]] = {}  # rule_id -> {(표기, 발음)}
    for c in chunks:
        for ex in c["examples"]:
            for pr in ex["pronunciations"]:
                examples.setdefault(ex["rule_id"], set()).add((ex["spelling"], pr))
    all_rules = {r for c in chunks for r in c["rule_ids"]}

    errors: list[str] = []
    entries = load_entries()
    if not entries:
        print("항목 없음")
        return 1
    for path, e in entries:
        eid = e.get("id", path.stem)
        err = lambda m: errors.append(f"{eid}: {m}")  # noqa: E731
        if path.stem != eid:
            err(f"파일 이름({path.stem})과 id 가 다름")
        for k in REQUIRED:
            if k not in e:
                err(f"필수 필드 없음: {k}")
        if errors and any(m.startswith(eid) and "필수 필드" in m for m in errors):
            continue
        # 계획표 대조
        row = plan.get(eid)
        if not row:
            err("plan.csv 에 없는 id")
        else:
            if row["kind"] != e["kind"]:
                err(f"kind 가 계획표({row['kind']})와 다름")
            plan_ph = row["target_phonemes"].split()
            if e["kind"] != "drill" and sorted(plan_ph) != sorted(e["target_phonemes"]):
                err(f"target_phonemes 가 계획표와 다름: {e['target_phonemes']} / {plan_ph}")
        # 통제 어휘
        if e["kind"] not in KINDS:
            err(f"kind: {e['kind']}")
        for c in e["cues"]:
            if c["modality"] not in MODALITIES:
                err(f"modality: {c['modality']}")
            for k in ("instruction", "reveals", "cannot_reveal"):
                if not c.get(k):
                    err(f"cue({c['modality']}).{k} 없음")
            if "requires_residual_hearing" not in c:
                err(f"cue({c['modality']}).requires_residual_hearing 없음")
            if c["modality"] == "auditory" and not c.get("requires_residual_hearing"):
                err("auditory 단서는 requires_residual_hearing 이 true 여야 함")
        if not e["cues"]:
            err("cues 가 비어 있음")
        for b in e["basis"]:
            if b["type"] not in BASIS_TYPES:
                err(f"basis.type: {b['type']}")
        for a in e["audience"]:
            if a not in AUDIENCE:
                err(f"audience: {a}")
        if e["unit_level"] not in UNIT:
            err(f"unit_level: {e['unit_level']}")
        if e["error_origins"] != ["articulation"]:
            err("error_origins 는 [\"articulation\"] 이어야 함")
        for r in e.get("related_rule_ids", []):
            if r not in all_rules:
                err(f"related_rule_ids 가 청크에 없음: {r}")
        if not e["open_questions"]:
            err("open_questions 가 비어 있음 (감수자에게 물을 것이 없는 초안은 의심해야 함)")
        if len(e["summary"]) > MAX_SUMMARY + 10:
            err(f"summary 가 김 ({len(e['summary'])}자)")
        for s in sentences(e["description"]):
            if len(s) > MAX_SENTENCE:
                err(f"description 문장이 김 ({len(s)}자): {s[:30]}…")
        # 감수 상태
        rv = e["review"]
        if rv["status"] not in STATUS:
            err(f"review.status: {rv['status']}")
        if rv["status"] == "reviewed":
            # 승인은 해당 분야 전문가 1인 이상 (docs/metadata-schema.md 3.1-1, 팀 결정 2026-11-17. 이전 기준은 2인)
            if rv["drafted_by"] == "ai_assisted" and sum(1 for r in rv["reviews"] if r["result"] == "approve") < 1:
                err("reviewed 인데 승인한 감수자가 없음")
        elif rv["status"] == "draft" and rv["reviews"]:
            err("draft 인데 감수 기록이 있음")
        # 종류별
        if e["kind"] == "contrast":
            ct = e.get("contrast")
            if not ct:
                err("contrast 블록 없음")
                continue
            members = ct["members"]
            tp = {p.split("@")[0] for p in e["target_phonemes"]}
            if set(members) != tp:
                err(f"contrast.members({members})와 target_phonemes({sorted(tp)})가 다름")
            for d in ct["diff_subtypes"]:
                if d not in DIFF:
                    err(f"diff_subtypes: {d}")
            want = expected_diff(members)
            if want and set(ct["diff_subtypes"]) != want:
                err(f"diff_subtypes {ct['diff_subtypes']} 가 자질표에서 계산한 {sorted(want)}와 다름")
            if not ct.get("minimal_pairs"):
                err("minimal_pairs 없음")
            for mp in ct.get("minimal_pairs", []):
                if mp["a"] == mp["b"]:
                    err(f"최소대립쌍의 두 낱말이 같음: {mp['a']}")
        if e["kind"] in DEV_SUBTYPES:
            k = e["kind"]
            blk = e.get(k)
            if not blk:
                err(f"{k} 블록 없음")
                continue
            for f in (DEV_FIELD[k], "how_to_notice"):
                if not blk.get(f):
                    err(f"{k}.{f} 없음")
            if not blk.get("diff_subtypes"):
                err(f"{k}.diff_subtypes 없음")
            for d in blk.get("diff_subtypes", []):
                if d not in DEV_SUBTYPES[k]:
                    err(f"{k}.diff_subtypes: {d} (허용: {sorted(DEV_SUBTYPES[k])})")
            m = re.search(r"diff_subtype=(\w+)", row["note"]) if row else None
            if m and m.group(1) not in blk.get("diff_subtypes", []):
                err(f"{k}.diff_subtypes {blk.get('diff_subtypes')} 에 계획표의 {m.group(1)} 가 없음")
            if "norm_exceptions" not in blk:
                err(f"{k}.norm_exceptions 없음 (규범상 그렇게 소리 나는 경우가 없으면 빈 배열로 둔다)")
            if not blk.get("with_without_pairs"):
                err(f"{k}.with_without_pairs 없음")
            for p in blk.get("with_without_pairs", []):
                if p["with"] == p["without"]:
                    err(f"with/without 낱말이 같음: {p['with']}")
        if e["kind"] == "drill":
            dr = e.get("drill")
            if not dr:
                err("drill 블록 없음")
                continue
            if dr["practice_type"] not in PRACTICE:
                err(f"practice_type: {dr['practice_type']}")
            for r in dr["rule_ids"]:
                if r not in all_rules:
                    err(f"drill.rule_ids 가 청크에 없음: {r}")
            for it in dr["items"]:
                base = it["rule_id"].split("-d")[0].split("-b")[0]
                pool = set()
                for rid, exs in examples.items():
                    if rid == it["rule_id"] or rid.split("-d")[0].split("-b")[0] == base:
                        pool |= exs
                if (it["spelling"], it["pronunciation"]) not in pool:
                    err(f"연습 낱말이 원문 예시에 없음: {it['spelling']}[{it['pronunciation']}] ({it['rule_id']})")
            if not dr["steps"] or not dr["success_criterion"]:
                err("steps 또는 success_criterion 없음")

    ids = [e["id"] for _, e in entries]
    print(f"항목 {len(entries)}개: {ids}")
    n_items = sum(len(e["drill"]["items"]) for _, e in entries if e["kind"] == "drill")
    n_pairs = sum(len(e["contrast"]["minimal_pairs"]) for _, e in entries if e["kind"] == "contrast")
    print(f"연습 낱말 {n_items}개(원문 예시와 대조), 최소대립쌍 {n_pairs}개(사전 확인은 감수자)")
    if errors:
        print(f"\n실패 {len(errors)}건")
        for m in errors:
            print("  " + m)
        return 1
    print("\n모든 검사 통과")
    return 0


CHECKLIST = [
    "조음 설명이 음성학적으로 정확하다",
    "각 단서가 듣지 않고도 수행 가능하다 (auditory 는 표시되어 있다)",
    "각 단서의 '알 수 있는 것'과 '알 수 없는 것'이 실제와 맞다",
    "학습자가 스스로 따라 할 수 있는 순서와 쉬운 말이다",
    "과잉 교정·부담·부상 위험이 있는 동작이 없다",
    "표준 발음법 및 rule_id 와 충돌하지 않는다",
    "격려하는 어조이고 진단·치료 표현이 없다",
    "승인 / 수정 후 재검토 / 반려 (한 가지를 선택하고 사유를 적는다)",
]
MOD_KO = {"visual_lip": "입 모양 보기", "visual_tongue": "혀 위치 그림·거울", "tactile_vibration": "손으로 떨림 느끼기",
          "tactile_airflow": "손으로 숨 느끼기", "visual_feedback": "화면 피드백", "auditory": "듣고 따라 하기"}


def sheet() -> int:
    if validate() != 0:
        print("검증에 실패해 시트를 만들지 않았습니다.")
        return 1
    plan = load_plan()
    L: list[str] = []
    L += ["# 조음 자료 시범 감수 시트", "",
          "- 생성: `python scripts/articulation_tools.py sheet` (항목 JSON에서 자동 생성. 이 파일을 직접 고치지 않는다)",
          "- 상태: **모두 초안입니다.** AI가 보조해 작성했고 전문가 확인을 거치지 않았습니다.",
          f"- 항목 {len(load_entries())}개", "",
          "## 감수자께", "",
          "1. 각 항목의 **본문**(학습자에게 보여 줄 내용)을 읽고 아래 표를 채워 주세요.",
          "2. **감수자께 드리는 질문**은 작성자가 확신하지 못해 본문에서 뺀 내용입니다. 답변이 본문 수정에 쓰입니다.",
          "3. 승인하지 않은 항목은 서비스에 들어가지 않습니다. 의견이 갈리면 세 번째 감수자가 봅니다.",
          "4. 성함은 기록하지 않고 감수자 번호(R01 등)와 직군만 기록합니다.", "",
          "- 감수자 번호: ______  직군: 언어재활사 / 특수교사 / 청각장애 당사자 자문  날짜: ________", ""]
    for _, e in load_entries():
        row = plan[e["id"]]
        L += ["---", "", f"## {row['label']}  (`{e['id']}`)", "",
              f"- 종류: {KIND_KO[e['kind']]}"
              f"  /  우선순위 {row['tier']}등급  /  대상 {', '.join(e['audience'])}  /  단위 {e['unit_level']}",
              f"- 작성: {'AI 보조 초안' if e['review']['drafted_by']=='ai_assisted' else '사람'}  /  상태: {e['review']['status']}", "",
              f"**요약**: {e['summary']}", "", "### 본문 (학습자에게 보여 줄 내용)", "", e["description"], ""]
        if e["kind"] == "contrast":
            ct = e["contrast"]
            L += [f"**구별하는 방법**: {ct['how_to_tell']}", "", "**연습 낱말(최소대립쌍)**: "
                  + ", ".join(f"{p['a']} / {p['b']} ({p['contrast']})" for p in ct["minimal_pairs"]), ""]
        if e["kind"] in DEV_SUBTYPES:
            k = e["kind"]
            blk = e[k]
            L += [f"**{'빠지는 소리' if k == 'deletion' else '끼어드는 소리'}**: {blk[DEV_FIELD[k]]}", "",
                  f"**알아차리는 방법**: {blk['how_to_notice']}", "",
                  "**있을 때 / 없을 때 낱말**: " + ", ".join(f"{p['with']} / {p['without']} ({p['note']})" for p in blk["with_without_pairs"]), ""]
            if blk["norm_exceptions"]:
                L += ["**규범상 그렇게 소리 나는 경우 (오류가 아님)**", ""] + [f"- {x}" for x in blk["norm_exceptions"]] + [""]
        if e["kind"] == "drill":
            dr = e["drill"]
            L += ["**연습 순서**", ""] + [f"- {s}" for s in dr["steps"]] + [""]
            L += ["**연습 낱말** (표준 발음법 원문 예시): " + ", ".join(f"{i['spelling']}[{i['pronunciation']}]" for i in dr["items"]), "",
                  f"**성공 기준**: {dr['success_criterion']}", ""]
        L += ["### 단서", "", "| 단서 | 하는 방법 | 알 수 있는 것 | 알 수 없는 것 | 청력 필요 |", "|---|---|---|---|---|"]
        for c in e["cues"]:
            L.append(f"| {MOD_KO[c['modality']]} | {c['instruction']} | {c['reveals']} | {c['cannot_reveal']} | {'예' if c['requires_residual_hearing'] else '아니오'} |")
        L += ["", f"**스스로 확인하기**: {e['self_check']}", "", "**주의**", ""] + [f"- {c}" for c in e["cautions"]]
        L += ["", "**근거**: " + " / ".join(f"{b['type']}: {b['ref']}" for b in e["basis"]), ""]
        L += ["### 감수자께 드리는 질문", ""] + [f"{i}. {q}" for i, q in enumerate(e["open_questions"], 1)] + ["", "답변: ", ""]
        L += ["### 확인표", "", "| # | 확인 사항 | 예 / 아니오 / 수정 | 의견 |", "|---|---|---|---|"]
        L += [f"| {i} | {c} | | |" for i, c in enumerate(CHECKLIST, 1)] + [""]
    SHEET.write_text("\n".join(L), encoding="utf-8", newline="\n")
    print(f"→ {SHEET.relative_to(ROOT)} ({len(L)}줄)")
    return 0


if __name__ == "__main__":
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    cmd = sys.argv[1] if len(sys.argv) > 1 else "validate"
    raise SystemExit({"validate": validate, "sheet": sheet}.get(cmd, validate)())
