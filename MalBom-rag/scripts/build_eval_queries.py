"""검색 평가용 질의셋(data/eval/queries.jsonl)을 만든다.

질의는 ②의 구조화된 분석 결과를 흉내 낸 것이다 (docs/metadata-schema.md 8.1).
정답(gold)은 사람이 붙이지 않고, 이미 확정된 정보에서 구조적으로 정한다.

  rule      표준 발음법 원문 예시에서. 글자대로 읽은 오류(또는 제21항처럼 표준이 아닌 발음)를 만들고,
            정답 청크는 그 예시가 실린 항이다.
  artic     조음 질의. 자질표에서 한 자질만 다른 음소 쌍을 대치 오류로 만들고,
            정답은 조음 작성 계획표(plan.csv)의 구별·설명 항목이다. 항목이 아직 없으므로 gold_state = planned.
  devins    생략·삽입 질의. 계획표의 생략·삽입 항목에서 만든다.
  none      정답 자료가 없어야 하는 질의 ("근거 부족"이 맞는 경우).

한계 (docs/eval-design.md 6장):
  - 청크와 같은 원문에서 만들었으므로 낱말을 질의에 넣으면 정답이 쉽게 드러난다(누수). 그래서 낱말 포함/제외를 따로 평가한다.
  - 실제 ② 출력의 분포나 오류 패턴이 아니다. 전문가가 라벨링한 실제 질의로 보강해야 한다.

실행:  python scripts/build_eval_queries.py
"""
from __future__ import annotations

import csv
import hashlib
import io
import itertools
import json
import re
import sys
from collections import Counter
from pathlib import Path

from articulation_tools import CONS, VOWELS, expected_diff, load_chunks, load_plan
from build_spr_chunks import decompose
from verify_spr_mapping import ROOT

OUT = ROOT / "data" / "eval" / "queries.jsonl"
HANGUL = re.compile(r"^[가-힣]+$")
POS = ("onset", "nucleus", "coda")
ONSET_CONS = [c for c in "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅈㅉㅊㅋㅌㅍㅎ"]
MONO = list(VOWELS)


def clean(s: str) -> str:
    return re.sub(r"[ː\s\-]", "", s)


def split_of(key: str) -> str:
    """질의가 개발용인지 시험용인지. 키(낱말·음소 쌍)에서 고정적으로 정한다. 시험용은 설정을 고르는 데 쓰지 않는다."""
    return "test" if int(hashlib.sha1(key.encode("utf-8")).hexdigest(), 16) % 5 == 0 else "dev"


def phon(j, pos: int):
    return None if j is None else f"{j}@{POS[pos]}"


def units_of(sylls):
    out = []
    for i, (on, nu, co) in enumerate(sylls):
        if on != "∅":
            out.append((i, 0, on))
        out.append((i, 1, nu))
        if co:
            out.append((i, 2, co))
    return out


def seg_value(syl, p):
    """음절의 해당 자리 음소. 없으면 None."""
    if p == 0:
        return None if syl[0] == "∅" else syl[0]
    if p == 1:
        return syl[1]
    return syl[2] or None


def segments(spoken, observed):
    """표준 발음(spoken)과 관측(observed)의 음절 단위 비교. 달라지는 자리마다 (i, pos, target, observed, left, right)."""
    obs_units = units_of(observed)
    out = []
    for i, (s, o) in enumerate(zip(spoken, observed)):
        for p in range(3):
            t, ob = seg_value(s, p), seg_value(o, p)
            if t == ob:
                continue
            k = next((n for n, u in enumerate(obs_units) if (u[0], u[1]) == (i, p)), None)
            if k is not None:  # 관측에 그 자리 음소가 있음
                left = obs_units[k - 1] if k > 0 else None
                right = obs_units[k + 1] if k + 1 < len(obs_units) else None
            else:  # 관측에 없음: 끼어들 자리의 앞뒤
                k = sum(1 for u in obs_units if (u[0], u[1]) < (i, p))
                left = obs_units[k - 1] if k > 0 else None
                right = obs_units[k] if k < len(obs_units) else None
            fmt = lambda u: None if u is None else phon(u[2], u[1])  # noqa: E731
            out.append((i, p, t, ob, fmt(left), fmt(right)))
    return out


def rule_queries(chunks, skipped: Counter) -> list[dict]:
    qs = []
    for c in chunks:
        rules = {r["rule_id"]: r for r in c["rules"]}
        for ex in c["examples"]:
            if not ex["pronunciations"]:
                skipped["발음이 원문에 없음"] += 1
                continue
            spelling, spoken = clean(ex["spelling"]), clean(ex["pronunciations"][0])
            cases = []
            if spelling != spoken:
                cases.append((spoken, spelling, "rule_not_applied"))
            for d in ex.get("disallowed", []):
                cases.append((spoken, clean(d), "disallowed_pattern"))
            if not cases:
                skipped["표기와 발음이 같고 불인정 발음도 없음"] += 1
                continue
            for spk, obs, origin in cases:
                if not (HANGUL.match(spk) and HANGUL.match(obs)):
                    skipped["숫자·기호 포함"] += 1
                    continue
                if len(spk) != len(obs):
                    skipped["음절 수가 달라 정렬 불가"] += 1
                    continue
                segs = segments(decompose(spk), decompose(obs))
                if not segs:
                    skipped["차이 없음"] += 1
                    continue
                rid = ex["rule_id"]
                rule = rules[rid]
                for (i, p, t, ob, left, right) in segs:
                    dt = "substitution" if t and ob else ("deletion" if t else "insertion")
                    qs.append({
                        "kind": "rule",
                        "split": split_of(ex["spelling"]),
                        "example": {"spelling": ex["spelling"], "pronunciation": ex["pronunciations"][0], "rule_id": rid,
                                    "observed_reading": obs},
                        "query": {
                            "target": {"phoneme": phon(t, p), "spelling_phoneme": phon(ob, p), "word": ex["spelling"],
                                       "left": left, "right": right, "rule_ids": [rid]},
                            "observed": {"phoneme": phon(ob, p)},
                            "diff_type": dt, "error_origin": origin,
                        },
                        "gold": {"chunk_ids": [c["chunk_id"]], "rule_ids": [rid], "exception_hit": "-d" in rid,
                                 "requires": rule["requires"]},
                    })
    return qs


def artic_queries(plan) -> list[dict]:
    qs = []
    contrast = {k: set(r["target_phonemes"].split()) for k, r in plan.items() if r["kind"] == "contrast"}
    profile_of = {tuple(r["target_phonemes"].split()): k for k, r in plan.items() if r["kind"] == "profile"}

    def add(t, o, pos_name, subs):
        subs = set(subs)
        tp, op = f"{t}@{pos_name}", f"{o}@{pos_name}"
        primary = sorted(k for k, ph in contrast.items() if {tp, op} <= ph)
        secondary = [profile_of[(p,)] for p in (tp, op) if (p,) in profile_of]
        qs.append({
            "kind": "artic", "split": split_of(f"{t}{o}{pos_name}"),
            "example": {"target": t, "observed": o, "position": pos_name},
            "query": {"target": {"phoneme": tp, "spelling_phoneme": tp, "word": None, "left": None, "right": None, "rule_ids": []},
                      "observed": {"phoneme": op}, "diff_type": "substitution", "diff_subtypes": sorted(subs),
                      "error_origin": "articulation"},
            "gold": {"primary": primary, "secondary": secondary, "gold_state": "planned",
                     "plan_gap": (not primary) and len(subs) == 1,
                     "note": ("구별 항목이 정답" if primary else
                              "단일 자질 차이인데 구별 항목이 계획에 없음 (계획 보완 후보)" if len(subs) == 1 else
                              "여러 자질이 달라 구별 항목 없음: 음소 설명만")},
        })

    multi = []
    for t, o in itertools.permutations(ONSET_CONS, 2):
        subs = set(expected_diff([t, o]))
        if len(subs) == 1:
            add(t, o, "onset", subs)
        else:
            multi.append((t, o, "onset", subs))
    # 여러 자질이 다른 쌍은 결정적으로 일부만
    for item in sorted(multi, key=lambda x: hashlib.sha1(f"{x[0]}{x[1]}".encode()).hexdigest())[:30]:
        add(*item)
    vmulti = []
    for t, o in itertools.permutations(MONO, 2):
        subs = expected_diff([t, o])
        if len(subs) == 1:
            add(t, o, "nucleus", subs)
        else:
            vmulti.append((t, o, "nucleus", subs))
    for item in sorted(vmulti, key=lambda x: hashlib.sha1(f"{x[0]}{x[1]}".encode()).hexdigest())[:10]:
        add(*item)
    for stop, nasal in (("ㄱ", "ㅇ"), ("ㄷ", "ㄴ"), ("ㅂ", "ㅁ")):
        add(stop, nasal, "coda", {"nasality"})
        add(nasal, stop, "coda", {"nasality"})
    return qs


def devins_queries(plan) -> list[dict]:
    qs = []
    for k, r in plan.items():
        if r["kind"] not in ("deletion", "insertion"):
            continue
        for ph in r["target_phonemes"].split():
            m = re.search(r"diff_subtype=(\w+)", r["note"])
            qs.append({
                "kind": "devins", "split": split_of(f"{k}{ph}"),
                "example": {"entry": k, "phoneme": ph},
                "query": {"target": {"phoneme": ph if r["kind"] == "deletion" else None,
                                     "spelling_phoneme": None if r["kind"] == "deletion" else ph,
                                     "word": None, "left": None, "right": None, "rule_ids": []},
                          "observed": {"phoneme": None if r["kind"] == "deletion" else ph},
                          "diff_type": r["kind"], "diff_subtypes": [m.group(1)] if m else [], "error_origin": "articulation"},
                "gold": {"primary": [k], "secondary": [], "gold_state": "planned",
                         "note": "규범상 소리 나지 않거나 끼어드는 경우와 구별해야 함 (norm_exceptions)"},
            })
    return qs


NONE_QUERIES = [
    ("음절 전체 생략", "syllable_deletion", "스키마에 없는 유형. 다룰지 정책 결정 필요"),
    ("음절 전체 삽입", "syllable_insertion", "스키마에 없는 유형. 다룰지 정책 결정 필요"),
    ("억양 이탈", "prosody", "운율 평가가 판정 모델의 출력인지 미확인"),
    ("말 속도 이탈", "prosody", "운율 평가가 판정 모델의 출력인지 미확인"),
]


def none_queries() -> list[dict]:
    return [{
        "kind": "none", "split": split_of(name),
        "example": {"description": name},
        "query": {"target": {"phoneme": None, "spelling_phoneme": None, "word": None, "left": None, "right": None, "rule_ids": []},
                  "observed": {"phoneme": None}, "diff_type": dt, "error_origin": "unknown"},
        "gold": {"insufficient": True, "reason": "no_rule_match", "note": note},
    } for name, dt, note in NONE_QUERIES]


def main() -> int:
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    chunks, plan = load_chunks(), load_plan()
    skipped: Counter = Counter()
    qs = rule_queries(chunks, skipped) + artic_queries(plan) + devins_queries(plan) + none_queries()

    # 같은 특징(음소·환경·유형)의 질의는 하나의 묶음으로 본다. 낱말을 쓰지 않는 평가에서는 묶음당 하나만 센다.
    def pattern(q):
        t = q["query"]["target"]
        rid = q["gold"].get("rule_ids", [None])[0] if q["kind"] == "rule" else q["kind"]
        return "|".join(str(x) for x in (rid, t["phoneme"], t["spelling_phoneme"], t["left"], t["right"], q["query"]["diff_type"],
                                         q["query"].get("error_origin"), q["example"].get("entry", "")))
    for n, q in enumerate(qs, 1):
        q["query_id"] = f"q{n:04d}"
        q["pattern_key"] = hashlib.sha1(pattern(q).encode("utf-8")).hexdigest()[:10]
    qs.sort(key=lambda q: q["query_id"])
    cols = ["query_id", "kind", "split", "pattern_key"]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8", newline="\n") as f:
        for q in qs:
            f.write(json.dumps({**{k: q[k] for k in cols}, **{k: v for k, v in q.items() if k not in cols}}, ensure_ascii=False) + "\n")

    # 정합성 검증
    errors = []
    chunk_ids = {c["chunk_id"] for c in chunks}
    ex_index = {c["chunk_id"]: {(e["spelling"], e["rule_id"]) for e in c["examples"]} for c in chunks}
    for q in qs:
        g = q["gold"]
        if q["kind"] == "rule":
            for cid in g["chunk_ids"]:
                if cid not in chunk_ids:
                    errors.append(f"{q['query_id']}: 없는 청크 {cid}")
                elif (q["example"]["spelling"], q["example"]["rule_id"]) not in ex_index[cid]:
                    errors.append(f"{q['query_id']}: 정답 청크에 예시가 없음")
        elif q["kind"] in ("artic", "devins"):
            for k in g["primary"] + g["secondary"]:
                if k not in plan:
                    errors.append(f"{q['query_id']}: 계획표에 없는 항목 {k}")
    if len({q["query_id"] for q in qs}) != len(qs):
        errors.append("query_id 중복")

    print(f"질의 {len(qs)}개 → {OUT.relative_to(ROOT)}")
    print("종류:", dict(Counter(q["kind"] for q in qs)))
    print("분할:", dict(Counter(q["split"] for q in qs)))
    rq = [q for q in qs if q["kind"] == "rule"]
    print(f"rule: 묶음(낱말 제외 시) {len({q['pattern_key'] for q in rq})}개, 낱말 {len({q['example']['spelling'] for q in rq})}개, "
          f"규칙 {len({q['gold']['rule_ids'][0] for q in rq})}개, 청크 {len({q['gold']['chunk_ids'][0] for q in rq})}개")
    print("  diff_type:", dict(Counter(q["query"]["diff_type"] for q in rq)))
    print("  error_origin:", dict(Counter(q["query"]["error_origin"] for q in rq)))
    print("  예외 조항(다만) 질의:", sum(q["gold"]["exception_hit"] for q in rq))
    print("  requires:", dict(Counter(r for q in rq for r in q["gold"]["requires"])))
    aq = [q for q in qs if q["kind"] == "artic"]
    print(f"artic: {len(aq)}개 (구별 항목 정답 {sum(1 for q in aq if q['gold']['primary'])}, "
          f"다자질이라 음소 설명만 {sum(1 for q in aq if not q['gold']['primary'] and not q['gold']['plan_gap'])}, "
          f"단일 자질인데 계획에 구별 항목 없음 {sum(q['gold']['plan_gap'] for q in aq)})")
    covered = {q["gold"]["rule_ids"][0] for q in rq}
    allr = [r["rule_id"] for c in chunks for r in c["rules"]]
    print(f"rule 질의가 없는 규칙 {len([r for r in allr if r not in covered])}/{len(allr)}개: {[r for r in allr if r not in covered]}")
    print("devins:", sum(q["kind"] == "devins" for q in qs), "개 / none:", sum(q["kind"] == "none" for q in qs), "개")
    print("제외된 예시:", dict(skipped))
    if errors:
        print(f"\n실패 {len(errors)}건")
        for e in errors[:20]:
            print("  " + e)
        return 1
    print("\n정합성 검사 통과")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
