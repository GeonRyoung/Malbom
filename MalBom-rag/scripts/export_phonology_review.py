#!/usr/bin/env python3
"""국어음운론 전문가(교수) 검수용 시트를 만든다. 결과는 outbox/ 에 CSV(엑셀에서 열림)로 쓴다.

  1 규칙      표준 발음법 규칙 69개: 우리가 정리한 요약·현상 태그·판정에 필요한 정보·적용 환경
  2 자질표    자음 19개·단모음 10개의 조음 자질
  3 질문      검수자께 드리는 질문
  4 시범항목  조음 시범 항목의 최소대립쌍과 음성학적 설명
  1차 규칙·질문  전체를 한꺼번에 맡기지 않고 먼저 보내는 최소 묶음: 허용 발음이 있는 규칙 행과 질문 1~3
                 (시트 1의 '검수 순서' 열이 1차인 행. docs/review-package.md 3장)

시트의 요약·태그·적용 환경은 **프로젝트가 조문을 읽고 작성한 것**이며 전문가 검수 전이다. 원문(조문)은 넣지 않는다.
outbox/ 는 .gitignore 대상이다. 문구를 고칠 때는 이 스크립트를 고치고 다시 실행한다.

사용: python scripts/export_phonology_review.py
"""
import csv
import glob
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CHUNKS = ROOT / "data" / "chunks" / "nikl-spr.jsonl"
CONDS = ROOT / "data" / "rules" / "nikl-spr-conditions.json"
ENTRIES = ROOT / "data" / "articulation" / "entries"
OUT = ROOT / "outbox"

# 약어 풀이 (data/rules/nikl-spr-conditions.json 의 notation)
SYM = {"V": "모음 전체", "V_i": "ㅣ·ㅑ·ㅕ·ㅛ·ㅠ", "C": "자음 전체", "#": "어말", "∅": "소리 없음(초성 자리가 비었거나 발음하지 않음)"}
POSITION = {"onset": "초성", "coda": "종성(받침)", "nucleus": "모음(핵)"}
BOUNDARY = {"any": "경계 무관", "none": "경계 없음", "word": "단어 경계", "lexical_morpheme": "실질 형태소 앞",
            "grammatical_morpheme": "조사·어미·접미사 앞"}
VARIANT = {"single": "하나만 표준", "variants": "원칙·허용 발음이 함께 있음", "disallowed": "표준이 아닌 발음을 명시", None: "(해당 없음)"}
REQUIRES = {"phon": "음운 환경", "morph": "형태소·문법 정보", "lexical": "낱말별 정보", "prosody": "운율·휴지"}
# 영문 태그의 한글 풀이는 프로젝트가 임의로 붙인 것이다. 맞지 않으면 고쳐 달라고 요청한다.
PHENOMENON = {
    "tensification": "경음화(된소리되기)", "cluster_simplification": "자음군 단순화(겹받침)",
    "coda_neutralization": "받침 중화(대표음)", "nasalization_obstruent": "장애음의 비음화",
    "nasalization_liquid": "유음의 비음화", "vowel_length": "모음의 길이", "h_aspiration": "ㅎ에 의한 거센소리",
    "liaison": "연음", "lateralization": "유음화", "n_insertion": "ㄴ 첨가", "vowel_monophthong": "단모음",
    "vowel_diphthong": "이중 모음", "h_fortis_s": "ㅎ 뒤 ㅅ의 된소리", "h_nasal": "ㅎ의 비음화",
    "h_deletion": "ㅎ 탈락", "liaison_after_neutral": "중화 뒤 연음", "letter_name": "자모 이름의 발음",
    "palatalization": "구개음화", "place_assim_disallowed": "위치 동화(표준 아님)",
    "glide_insertion_allowed": "반모음 첨가(허용)", "sai_siot": "사이시옷", "none": "음운 변동 아님",
}
CONS_KO = {"bilabial": "양순", "alveolar": "치조", "palatal": "경구개", "velar": "연구개", "glottal": "후두(성문)",
           "stop": "파열", "fricative": "마찰", "affricate": "파찰", "nasal": "비음", "liquid": "유음",
           "lax": "평음", "tense": "경음", "aspirated": "격음", "-": "(구분 없음)"}
VOWEL_KO = {"high": "고", "mid": "중", "low": "저", "front": "전설", "back": "후설"}

# scripts/articulation_tools.py 의 자질표와 같다. 값을 바꾸면 그쪽도 함께 바꾼다.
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

QUESTIONS = [
    ("모음 체계", "표준 발음법은 단모음 ㅐ와 ㅔ를 구별해 발음하도록 정하지만, 현실에서는 구별하지 않는 화자가 많다고 알고 있습니다. 이 서비스가 두 모음을 **구별해 오류로 판정하지 않고 둘 다 정답으로 허용하는 쪽**이 타당한지 의견을 부탁드립니다.",
     "구별 판정을 하면 구별하지 못하는 아이에게 고칠 수 없는 지적이 반복될 수 있습니다. 음성 인식 모델의 음소 집합을 정하는 일과 함께 결정해야 합니다.", "시트 2"),
    ("근거 확인", "저희 문서에 'ㅐ/ㅔ를 구별하는 사람이 드물다는 점은 표준 발음법 제1항 해설도 같은 취지'라고 적었습니다. **해설 원문을 확인하지 않고 쓴 서술입니다.** 이 점을 표준어 규정 해설이나 학계에서 어떻게 설명하는지, 근거로 인용할 만한 문헌이 있으면 알려 주세요.",
     "이 프로젝트의 데이터에는 조문만 있고 해설은 없습니다.", "—"),
    ("허용 발음", "시트 1의 '발음 유형' 열이 '원칙·허용 발음이 함께 있음' 또는 '표준이 아닌 발음을 명시'인 규칙을 판정에서 **허용되는 발음**으로 다루려고 합니다. 이 목록이 완전한지, 허용 발음을 놓치거나 잘못 넣은 곳이 있는지 확인해 주세요. (예: 제4항 붙임 ㅚ·ㅟ의 단모음·이중 모음 발음, 제5항 다만 ㅖ의 [ㅔ], 제30항 사이시옷의 [ㄷ])",
     "발음이 틀렸는지 판정할 때 허용 발음을 오류로 처리하면 안 되기 때문에 정확성이 중요합니다.", "시트 1"),
    ("판정에 필요한 정보", "시트 1의 '판정에 필요한 정보'(음운 환경 / 형태소·문법 정보 / 낱말별 정보 / 운율·휴지) 분류가 맞는지 확인해 주세요. 특히 **형태소나 낱말 정보 없이는 적용 여부를 알 수 없는 규칙**(경음화, ㄴ 첨가, 사이시옷 등)을 음성 인식 결과만으로 판정할 때 생기는 한계에 대한 의견도 부탁드립니다.",
     "음성 인식 결과에는 음소만 있어서, 형태소·낱말 정보는 사전이나 별도 정보로 채워야 합니다.", "시트 1"),
    ("현상 태그", "시트 1의 '음운 현상 태그'(22종)의 용어와 분류가 국어음운론 관점에서 타당한지, 빠진 현상이나 겹치는 태그가 있는지 의견을 부탁드립니다. 한글 풀이는 프로젝트가 임의로 붙인 것이니 맞지 않으면 고쳐 주세요.",
     "태그는 검색 필터로만 쓰이고 사용자에게 보이지 않습니다.", "시트 1"),
    ("적용 환경 표기", "시트 1의 '적용 환경'(자리, 자기 음소, 앞·뒤 음소, 경계, 결과)이 각 규칙을 정확히 나타내는지 확인해 주세요. 틀린 환경을 찾으시면 해당 행에 표시해 주시면 됩니다. 연음처럼 소리가 다음 음절로 옮겨지는 현상을 이 표기로 나타내는 것이 적절한지도 의견을 부탁드립니다.",
     "이 표기는 조문을 읽고 프로젝트가 만든 것으로 전문가 검수 전입니다. 사용자 응답에는 쓰지 않고 검색 보조로만 씁니다.", "시트 1"),
    ("자질표", "시트 2의 조음 자질이 적절한지 확인해 주세요. 특히 ㅅ을 평음으로 둔 것, ㅎ의 위치와 방식, ㅈ 계열을 경구개로 둔 것, ㅏ를 후설 저모음으로 둔 것, ㅚ·ㅟ를 전설 원순 단모음으로 둔 것, 단모음 10개 체계가 표준 발음법과 현대 한국어에 맞는지 의견을 부탁드립니다.",
     "이 자질표에서 '구별' 연습 항목 31개를 기계적으로 뽑았습니다.", "시트 2"),
    ("구별 쌍", "자질표에서 자질 하나만 다른 쌍을 기계적으로 뽑아 구별 항목 31개(평·경·격 5, 파열음 위치 3, 조음 방식 3, 받침 비음 3, 모음 17)를 만들었습니다. **음운론적으로 의미 있는 쌍인지, 빠진 중요한 쌍이 있는지** 의견을 부탁드립니다.",
     "어느 구별이 실제로 중요한지는 알지 못하고 구조에서 기계적으로 뽑았습니다.", "시트 2"),
    ("시범 항목", "시트 4의 최소대립쌍 10쌍(사전 미확인)과 조음 설명의 음성학적 주장이 맞는지 확인해 주세요. 예: 평음·경음·격음의 기류 세기 순서(ㅍ > ㅂ > ㅃ), ㄴ과 ㄹ의 차이, 받침 ㄱ과 ㅇ의 차이. 청각장애 아동에게 어떻게 가르치는지는 묻지 않습니다.",
     "교수법이 아니라 **음성학적 사실**만 확인을 요청드립니다. 교수법은 언어재활사·특수교사가 따로 확인합니다.", "시트 4"),
    ("발음 변환기", "규칙 기반 발음 변환기(G2P)로 표준 발음법의 예시를 변환했을 때 표준 발음과 같은 결과가 나오는지가 이 서비스의 판정 전제입니다. 규칙 기반 변환기가 표준 발음법을 **어디까지 구현할 수 있고 어디서 한계가 있는지** 의견을 부탁드립니다.",
     "아직 저희 예시로 변환기를 점검해 보지 않았습니다.", "—"),
]


def jl(path):
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]


def expand(v):
    if v is None:
        return ""
    items = v if isinstance(v, list) else list(v) if isinstance(v, str) and v not in SYM else [v]
    return " ".join(SYM.get(x, x) for x in items)


def render_condition(c):
    parts = [f"{POSITION.get(c['position'], c['position'])} 자리 {expand(c['self'])} → {expand(c['result'])}"]
    if c.get("left"):
        parts.append(f"앞: {expand(c['left'])}")
    if c.get("right"):
        parts.append(f"뒤: {expand(c['right'])}")
    parts.append(f"경계: {BOUNDARY.get(c.get('boundary'), c.get('boundary'))}")
    if c.get("allows_variants"):
        parts.append("허용 발음 있음")
    if c.get("disallowed"):
        parts.append(f"표준 아님: {expand(c['disallowed'])}")
    text = " / ".join(parts)
    if c.get("note"):
        text += f"  ※ {c['note']}"
    return text


def write(name, header, rows):
    OUT.mkdir(exist_ok=True)
    path = OUT / name
    with path.open("w", encoding="utf-8-sig", newline="") as f:  # 엑셀에서 한글이 깨지지 않도록 BOM
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)
    print(f"{name}: {len(rows)}행")


FIRST_ROUND = "1차"   # 허용 발음이 있는 규칙. 판정에서 오류로 처리하면 안 되므로 가장 먼저 확인받는다
LATER_ROUND = "2차"   # 나머지. 검색 필터(경로 B)를 쓰기 전에 확인받는다 (docs/review-package.md 3장)
FIRST_ROUND_QUESTIONS = 3  # 1차 묶음의 질문은 QUESTIONS 의 앞 3개(ㅐ/ㅔ 방침, 근거 확인, 허용 발음)


def sheet_rules():
    chunks = jl(CHUNKS)
    no_cond = json.loads(CONDS.read_text(encoding="utf-8"))["no_conditions"]
    rows = []
    for ch in chunks:
        for r in ch["rules"]:
            rid = r["rule_id"]
            conds = [c for c in ch["conditions"] if c["rule_id"] == rid]
            env = "\n".join(render_condition(c) for c in conds) if conds else f"(적용 환경 없음: {no_cond.get(rid, '조문이 음소 환경으로 표현되지 않음')})"
            exs = [e for e in ch["examples"] if e["rule_id"] == rid][:6]
            ex = ", ".join(f"{e['spelling']}[{'/'.join(e['pronunciations'])}]" if any(e["pronunciations"]) else e["spelling"]
                           for e in exs)
            rows.append([
                FIRST_ROUND if r.get("variant") in ("variants", "disallowed") else LATER_ROUND,
                ch["cite_label"].replace("표준 발음법 ", ""), rid, r["where"], r["summary"],
                VARIANT.get(r.get("variant"), r.get("variant")),
                "; ".join(f"{p} ({PHENOMENON.get(p, '')})" for p in r["phenomena"]),
                ", ".join(REQUIRES.get(q, q) for q in r["requires"]) or "(해당 없음)",
                env, ex, "", "", "", ""])
    return rows


def main():
    rows = sheet_rules()
    write("phonology-1-규칙.csv",
          ["검수 순서", "항", "규칙 ID", "위치", "프로젝트가 정리한 요약", "발음 유형", "음운 현상 태그(영문 + 임의 풀이)",
           "판정에 필요한 정보", "적용 환경(프로젝트가 작성)", "원문 예시(최대 6)",
           "[기입] 적용 환경 정확성 (맞음/수정/모름)", "[기입] 현상 태그 적절성 (맞음/수정/모름)",
           "[기입] 필요한 정보 분류 (맞음/수정/모름)", "[기입] 의견·수정 제안"], rows)

    feat = []
    for p, (place, manner, pho) in CONS.items():
        feat.append(["자음", p, CONS_KO[place], CONS_KO[manner], CONS_KO[pho], "", ""])
    for p, (h, b, rd) in VOWELS.items():
        feat.append(["단모음", p, VOWEL_KO[h] + "모음", VOWEL_KO[b], "원순" if rd else "평순", "", ""])
    write("phonology-2-자질표.csv",
          ["구분", "음소", "자음: 조음 위치 / 모음: 높이", "자음: 조음 방식 / 모음: 전후", "자음: 발성 유형 / 모음: 원순성",
           "[기입] 맞음/수정/모름", "[기입] 의견"], feat)

    write("phonology-3-질문.csv", ["번호", "구분", "질문", "배경", "관련 시트", "[기입] 답변"],
          [[i, a, b, c, d, ""] for i, (a, b, c, d) in enumerate(QUESTIONS, 1)])

    items = []
    for f in sorted(glob.glob(str(ENTRIES / "*.json"))):
        d = json.loads(Path(f).read_text(encoding="utf-8"))
        c = d.get("contrast")
        if not c:
            continue
        items.append([d["id"], "음성학적 설명", c["how_to_tell"], "사실로서 맞는지 확인 (교수법이 아니라 음성학적 사실만)", "", ""])
        for mp in c["minimal_pairs"]:
            items.append([d["id"], "최소대립쌍", f"{mp['a']} / {mp['b']} ({mp['contrast']})",
                          "실재하는 낱말이고 해당 소리만 다른 쌍인가 (사전 미확인)", "", ""])
    write("phonology-4-시범항목.csv",
          ["항목 ID", "구분", "내용", "확인 요청", "[기입] 맞음/수정/모름", "[기입] 의견"], items)
    # 1차 묶음: 허용 발음이 있는 규칙만, 질문 1~3만. 시트 1·3에서 뽑은 것이라 내용이 어긋나지 않는다.
    first = [r for r in rows if r[0] == FIRST_ROUND]
    write("phonology-1차-규칙.csv",
          ["항", "규칙 ID", "위치", "프로젝트가 정리한 요약", "발음 유형", "적용 환경(프로젝트가 작성)", "원문 예시(최대 6)",
           "[기입] 허용 발음 표시 (맞음/수정/모름)", "[기입] 의견·수정 제안"],
          [[r[1], r[2], r[3], r[4], r[5], r[8], r[9], "", ""] for r in first])
    write("phonology-1차-질문.csv", ["번호", "구분", "질문", "배경", "관련 시트", "[기입] 답변"],
          [[i, a, b.replace("시트 1", "규칙 시트"), c, "규칙 시트" if d == "시트 1" else d, ""]
           for i, (a, b, c, d) in enumerate(QUESTIONS[:FIRST_ROUND_QUESTIONS], 1)])
    print(f"→ {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
