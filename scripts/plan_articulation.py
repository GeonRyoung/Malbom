"""조음 자료(자체 작성) 작성 계획표를 만든다.

입력  data/chunks/nikl-spr.jsonl  (표준 발음법 청크: 어떤 음소가 규칙에 얼마나 나오는지)
출력  data/articulation/plan.csv   (작성할 항목 목록, 우선순위, 상태)

항목은 세 종류다.
  profile   음소 하나의 조음 설명 (chunk_role = articulation)
  contrast  두 음소(또는 세 음소)를 구별하는 방법 (chunk_role = articulation)
  drill     음운 현상별 연습 활동 (chunk_role = practice)

우선순위는 표준 발음법 청크에서 그 음소가 '대상 음소'로 몇 번 나오는지로 센다.
자주 나오는 음소일수록 설명 LLM이 근거를 찾을 일이 많다.
이 순위는 규범 쪽 빈도이지 청각장애 학습자의 실제 오류 빈도가 아니다. 감수자가 조정해야 한다.

실행:  python scripts/plan_articulation.py
"""
from __future__ import annotations

import csv
import io
import itertools
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CHUNKS = ROOT / "data" / "chunks" / "nikl-spr.jsonl"
OUT = ROOT / "data" / "articulation" / "plan.csv"

# --- 자질표 (docs/metadata-schema.md 5.2, 5.3) -------------------------------
# (place, manner, phonation)
CONS = {
    "ㅂ": ("bilabial", "stop", "lax"), "ㅃ": ("bilabial", "stop", "tense"), "ㅍ": ("bilabial", "stop", "aspirated"),
    "ㅁ": ("bilabial", "nasal", "-"),
    "ㄷ": ("alveolar", "stop", "lax"), "ㄸ": ("alveolar", "stop", "tense"), "ㅌ": ("alveolar", "stop", "aspirated"),
    "ㅅ": ("alveolar", "fricative", "lax"), "ㅆ": ("alveolar", "fricative", "tense"),
    "ㄴ": ("alveolar", "nasal", "-"), "ㄹ": ("alveolar", "liquid", "-"),
    "ㅈ": ("palatal", "affricate", "lax"), "ㅉ": ("palatal", "affricate", "tense"), "ㅊ": ("palatal", "affricate", "aspirated"),
    "ㄱ": ("velar", "stop", "lax"), "ㄲ": ("velar", "stop", "tense"), "ㅋ": ("velar", "stop", "aspirated"),
    "ㅇ": ("velar", "nasal", "-"),
    "ㅎ": ("glottal", "fricative", "-"),
}
ONSETS = [c for c in "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅈㅉㅊㅋㅌㅍㅎ"]  # 초성 ㅇ은 음소가 아님
CODAS = list("ㄱㄴㄷㄹㅁㅂㅇ")
# (height, backness, rounded)
VOWELS = {
    "ㅣ": ("high", "front", False), "ㅟ": ("high", "front", True),
    "ㅡ": ("high", "back", False), "ㅜ": ("high", "back", True),
    "ㅔ": ("mid", "front", False), "ㅚ": ("mid", "front", True),
    "ㅓ": ("mid", "back", False), "ㅗ": ("mid", "back", True),
    "ㅐ": ("low", "front", False), "ㅏ": ("low", "back", False),
}
DIPHTHONGS = list("ㅑㅒㅕㅖㅘㅙㅛㅝㅞㅠㅢ")  # 제5항

PHEN_KO = {
    "vowel_monophthong": "단모음 발음", "vowel_diphthong": "이중 모음 발음", "coda_neutralization": "받침의 대표음 발음",
    "cluster_simplification": "겹받침 발음", "h_aspiration": "ㅎ과 결합한 거센소리", "h_fortis_s": "ㅎ 뒤 ㅅ의 된소리",
    "h_nasal": "ㅎ 뒤 ㄴ", "h_deletion": "ㅎ을 발음하지 않음", "liaison": "연음", "liaison_after_neutral": "대표음으로 바꾼 뒤 연음",
    "letter_name": "한글 자모 이름의 받침", "palatalization": "구개음화", "nasalization_obstruent": "장애음의 비음화",
    "nasalization_liquid": "ㄹ의 비음화", "lateralization": "유음화", "place_assim_disallowed": "인정하지 않는 자음 동화",
    "glide_insertion_allowed": "'어'의 [여] 발음 허용", "tensification": "경음화", "n_insertion": "ㄴ 첨가", "sai_siot": "사이시옷 발음",
}


def load_chunks() -> list[dict]:
    return [json.loads(l) for l in CHUNKS.read_text(encoding="utf-8").splitlines() if l.strip()]


def main() -> int:
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    chunks = load_chunks()

    # 음소@자리 → 그 음소를 대상으로 하는 청크(항) 수
    freq: Counter[str] = Counter()
    for c in chunks:
        for t in set(c["target_phonemes"]):
            freq[t] += 1
    phen_rules: Counter[str] = Counter()
    for c in chunks:
        for r in c["rules"]:
            for p in r["phenomena"]:
                phen_rules[p] += 1

    rows: list[dict] = []

    def add(kind, ident, label, phonemes, priority, note=""):
        rows.append({"id": ident, "kind": kind, "label": label, "target_phonemes": " ".join(phonemes),
                     "spr_freq": priority, "tier": "", "status": "todo", "author": "", "reviewer_1": "", "reviewer_2": "", "note": note})

    # 1. profile: 초성 자음 18, 종성 7, 단모음 10, 이중 모음 11
    for c in ONSETS:
        add("profile", f"art-c-{c}-onset", f"초성 {c}", [f"{c}@onset"], freq[f"{c}@onset"])
    for c in CODAS:
        note = "받침 ㄱㄷㅂ은 닫히기만 하고 터지지 않는 소리(불파음)" if c in "ㄱㄷㅂ" else ""
        add("profile", f"art-c-{c}-coda", f"종성 {c}", [f"{c}@coda"], freq[f"{c}@coda"], note)
    for v in VOWELS:
        add("profile", f"art-v-{v}", f"단모음 {v}", [f"{v}@nucleus"], freq[f"{v}@nucleus"])
    for v in DIPHTHONGS:
        add("profile", f"art-d-{v}", f"이중 모음 {v}", [f"{v}@nucleus"], freq[f"{v}@nucleus"])

    # 2. contrast
    #  (a) 발성 유형 세트: 같은 위치·방식에서 평음·경음·격음이 갖춰진 묶음 (스키마 diff_subtype = phonation)
    groups: dict[tuple, list[str]] = {}
    for c, (pl, mn, ph) in CONS.items():
        if ph in ("lax", "tense", "aspirated"):
            groups.setdefault((pl, mn), []).append(c)
    for (pl, mn), members in groups.items():
        add("contrast", "art-x-phon-" + "".join(members), f"{'·'.join(members)} (평음·경음·격음)" if len(members) == 3 else f"{'·'.join(members)} (평음·경음)",
            [f"{m}@onset" for m in members], max(freq[f"{m}@onset"] for m in members), "diff_subtype=phonation")
    #  (b) 조음 위치: 같은 방식·발성에서 위치만 다른 쌍 (place)
    for ph in ("lax", "tense", "aspirated"):
        mem = [c for c, (pl, mn, p) in CONS.items() if mn == "stop" and p == ph]
        add("contrast", f"art-x-place-stop-{ph}", f"파열음({ph}) 위치 구별: {'·'.join(mem)}",
            [f"{m}@onset" for m in mem], max(freq[f"{m}@onset"] for m in mem), "diff_subtype=place")
    #  (c) 조음 방식: 같은 위치에서 방식이 다른 쌍 (manner / nasality)
    seen = set()
    for a, b in itertools.combinations(CONS, 2):
        (pa, ma, ha), (pb, mb, hb) = CONS[a], CONS[b]
        if pa == pb and ma != mb and ha == hb and (a, b) not in seen and "ㅇ" not in (a, b) and "ㅎ" not in (a, b):
            seen.add((a, b))
            add("contrast", f"art-x-manner-{a}{b}", f"{a} / {b}", [f"{a}@onset", f"{b}@onset"],
                max(freq[f"{a}@onset"], freq[f"{b}@onset"]), "diff_subtype=manner")
    #  (c-2) 비음과 같은 위치의 평음 파열음 구별: 받침 자리 (nasality). 장애음의 비음화(제18항)의 결과 쌍
    for stop, nasal in (("ㄱ", "ㅇ"), ("ㄷ", "ㄴ"), ("ㅂ", "ㅁ")):
        add("contrast", f"art-x-nasality-coda-{stop}{nasal}", f"받침 {stop} / {nasal}",
            [f"{stop}@coda", f"{nasal}@coda"], max(freq[f"{stop}@coda"], freq[f"{nasal}@coda"]), "diff_subtype=nasality; 제18항")
    #  (d) 모음: 자질 하나만 다른 쌍
    names = ["height", "backness", "rounding"]
    for a, b in itertools.combinations(VOWELS, 2):
        diff = [n for n, x, y in zip(names, VOWELS[a], VOWELS[b]) if x != y]
        if len(diff) == 1:
            sub = {"height": "vowel_height", "backness": "vowel_backness", "rounding": "vowel_rounding"}[diff[0]]
            add("contrast", f"art-x-{sub}-{a}{b}", f"{a} / {b}", [f"{a}@nucleus", f"{b}@nucleus"],
                max(freq[f"{a}@nucleus"], freq[f"{b}@nucleus"]), f"diff_subtype={sub}")

    # 3. drill: 음운 현상별 연습 활동 (음의 길이·자모 이름은 제외 대상으로 표시)
    for p, name in PHEN_KO.items():
        note = ""
        if p in ("letter_name",):
            note = "평가 범위 확인 필요(제16항)"
        add("drill", f"art-p-{p}", f"{name} 연습", [], phen_rules[p], f"phenomena={p}; {note}".strip("; "))

    # 우선순위 등급: 빈도 상위 → 1, 중간 → 2, 0 → 3
    nonzero = sorted({r["spr_freq"] for r in rows if r["spr_freq"] > 0}, reverse=True)
    for r in rows:
        f = r["spr_freq"]
        r["tier"] = 3 if f == 0 else (1 if f >= 4 else 2)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8-sig", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0]))
        w.writeheader()
        for r in sorted(rows, key=lambda r: (r["tier"], -r["spr_freq"], r["kind"], r["id"])):
            w.writerow(r)

    # 요약
    print(f"항목 {len(rows)}개 → {OUT.relative_to(ROOT)}")
    by = Counter((r["kind"], r["tier"]) for r in rows)
    for kind in ("profile", "contrast", "drill"):
        print(kind, {t: by[(kind, t)] for t in (1, 2, 3)}, "합", sum(by[(kind, t)] for t in (1, 2, 3)))
    print("tier 합", {t: sum(v for (k, tt), v in by.items() if tt == t) for t in (1, 2, 3)})
    ids = [r["id"] for r in rows]
    assert len(ids) == len(set(ids)), "id 중복"
    print("\n상위 음소@자리 빈도:", freq.most_common(14))
    print("tier 1 항목:", [r["label"] for r in rows if r["tier"] == 1][:40])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
