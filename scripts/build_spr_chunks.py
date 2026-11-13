"""표준 발음법 청크를 만든다 (항 단위 30개).

입력
  data/source/nikl-spr-2017-13.txt     원문 조문
  docs/spr-mapping.md                  규칙 ID·태그·예시 (원문 대조 완료)
  data/rules/nikl-spr-conditions.json  규칙별 적용 환경 (프로젝트 작성, 검수 전)
출력
  data/chunks/nikl-spr.jsonl           청크 30개
  data/chunks/nikl-spr.parents.jsonl   장(章) 7개 — parent_id 가 가리키는 대상

실행:  python scripts/build_spr_chunks.py
"""
from __future__ import annotations

import io
import json
import re
import sys
from pathlib import Path

from verify_spr_mapping import DOC, ROOT, load_rows, load_source, norm

COND = ROOT / "data" / "rules" / "nikl-spr-conditions.json"
OUT = ROOT / "data" / "chunks" / "nikl-spr.jsonl"
OUT_PARENTS = ROOT / "data" / "chunks" / "nikl-spr.parents.jsonl"

SOURCE_ID = "nikl-spr"
SCHEMA_VERSION = "0.3"

CHAPTERS = [
    (1, "총칙", range(1, 2)),
    (2, "자음과 모음", range(2, 6)),
    (3, "음의 길이", range(6, 8)),
    (4, "받침의 발음", range(8, 17)),
    (5, "음의 동화", range(17, 23)),
    (6, "경음화", range(23, 29)),
    (7, "음의 첨가", range(29, 31)),
]

ONSETS = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
NUCLEI = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"
CODAS = [""] + list("ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ")
JAMO = set(ONSETS) | set(NUCLEI) | set(CODAS[1:])
CLASSES = {"V", "V_i", "C", "#", "∅"}
POSITIONS = {"onset", "nucleus", "coda"}
BOUNDARIES = {"any", "none", "grammatical_morpheme", "lexical_morpheme", "word"}

EXAMPLE = re.compile(r"^(?P<sp>[^\[\]]+?)\[(?P<pr>[^\]]+)\](?:\(×\[(?P<dis>[^\]]+)\]\))?$")


def as_list(v):
    """문자열은 글자 단위로 쪼개고, 배열은 그대로 둔다."""
    if v is None:
        return None
    return list(v) if isinstance(v, str) else list(v)


def decompose(text: str) -> list[tuple[str, str, str]]:
    """한글 음절을 (초성, 중성, 종성) 호환 자모로 분해. 초성 ㅇ은 '∅'."""
    out = []
    for ch in text:
        code = ord(ch) - 0xAC00
        if 0 <= code < 11172:
            on = ONSETS[code // 588]
            out.append(("∅" if on == "ㅇ" else on, NUCLEI[(code % 588) // 28], CODAS[code % 28]))
    return out


def parse_example(rule_id: str, ex: str) -> dict:
    m = EXAMPLE.match(ex)
    form = m["sp"] if m else ex
    item = {"rule_id": rule_id, "spelling": form.replace("-", "")}
    if "-" in form:
        item["morph_split"] = form
    if not m:
        item["pronunciations"] = []  # 원문이 발음을 적지 않은 예시
        return item
    pron = m["pr"]
    if "→" in pron:
        *steps, pron = pron.split("→")
        item["steps"] = steps
    item["pronunciations"] = pron.split("/")
    if m["dis"]:
        item["disallowed"] = [m["dis"]]
    return item


def expand_condition(rule_id: str, raw: dict, errors: list[str]) -> dict:
    c = {
        "rule_id": rule_id,
        "position": raw["position"],
        "self": as_list(raw["self"]),
        "left": as_list(raw.get("left")),
        "right": as_list(raw.get("right")),
        "boundary": raw.get("boundary", "any"),
        "result": as_list(raw["result"]),
    }
    if raw.get("allows_variants"):
        c["allows_variants"] = True
    if "disallowed" in raw:
        c["disallowed"] = as_list(raw["disallowed"])
    if "note" in raw:
        c["note"] = raw["note"]

    if c["position"] not in POSITIONS:
        errors.append(f"{rule_id}: position '{c['position']}'")
    if c["boundary"] not in BOUNDARIES:
        errors.append(f"{rule_id}: boundary '{c['boundary']}'")
    for key in ("self", "left", "right", "result", "disallowed"):
        for tok in c.get(key) or []:
            if tok not in JAMO and tok not in CLASSES:
                errors.append(f"{rule_id}: {key}에 알 수 없는 값 '{tok}'")
    unknown = set(raw) - {"position", "self", "left", "right", "boundary", "result",
                          "allows_variants", "disallowed", "note"}
    if unknown:
        errors.append(f"{rule_id}: 알 수 없는 키 {sorted(unknown)}")
    return c


def check_against_examples(rule: dict, conds: list[dict], examples: list[dict], warnings: list[str]) -> None:
    """작성한 환경이 원문 예시와 어긋나지 않는지 본다.

    예시마다 '표기에 self 음소가 그 자리에 있고, 발음에 result 음소가 있는' 조건이 하나는 있어야 한다.
    """
    for ex in examples:
        if not ex["pronunciations"]:
            continue
        spelled = decompose(ex["spelling"])
        spoken = {j for p in ex["pronunciations"] for syl in decompose(p) for j in syl}
        idx = {"onset": 0, "nucleus": 1, "coda": 2}
        ok = False
        for c in conds:
            self_ok = any(t in CLASSES for t in c["self"]) or any(
                syl[idx[c["position"]]] in c["self"] for syl in spelled)
            result_ok = any(t in CLASSES for t in c["result"]) or bool(spoken & set(c["result"]))
            if self_ok and result_ok:
                ok = True
                break
        if not ok:
            warnings.append(f"{rule['id']}: 예시 '{ex['spelling']}[{'/'.join(ex['pronunciations'])}]'에 맞는 조건 없음")


def phenomena_names() -> dict[str, str]:
    doc = DOC.read_text(encoding="utf-8")
    index = doc.split("## 3. 태그별 역색인")[1].split("## 4.")[0]
    names = {}
    for line in index.splitlines():
        if line.startswith("| `"):
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            names[cells[0].strip("`")] = cells[1]
    return names


def uniq(items):
    seen, out = set(), []
    for x in items:
        if x not in seen:
            seen.add(x)
            out.append(x)
    return out


def main() -> int:
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    src = load_source()
    rows = load_rows()
    cond_data = json.loads(COND.read_text(encoding="utf-8"))
    cond_rules, no_cond = cond_data["rules"], cond_data["no_conditions"]
    names = phenomena_names()
    errors: list[str] = []
    warnings: list[str] = []

    row_ids = [r["id"] for r in rows]
    for rid in row_ids:
        if (rid in cond_rules) == (rid in no_cond):
            errors.append(f"{rid}: conditions 파일의 rules / no_conditions 중 정확히 한 곳에 있어야 함")
    for rid in list(cond_rules) + list(no_cond):
        if rid not in row_ids:
            errors.append(f"{rid}: 대응표에 없는 rule_id")

    chapter_of = {a: (n, title) for n, title, arts in CHAPTERS for a in arts}
    chunks = []
    for art in range(1, 31):
        ch_no, ch_title = chapter_of[art]
        art_rows = [r for r in rows if r["article"] == art]
        conditions, exceptions, targets, examples, rules = [], [], [], [], []
        for r in art_rows:
            rid = r["id"]
            exs = [parse_example(rid, e) for e in r["examples"]]
            examples += exs
            rules.append({
                "rule_id": rid,
                "where": r["where"],
                "summary": r["content"],
                "phenomena": r["phenomena"],
                "requires": r["requires"],
                "variant": {"단일": "single", "복수": "variants", "불인정": "disallowed", "—": None}[r["variant"]],
            })
            entry = cond_rules.get(rid)
            if not entry:
                continue
            conds = [expand_condition(rid, c, errors) for c in entry["conditions"]]
            check_against_examples(r, conds, exs, warnings)
            (exceptions if re.search(r"-d\d+$", rid) else conditions).extend(conds)
            for pos, jamo in entry["targets"].items():
                if pos not in POSITIONS:
                    errors.append(f"{rid}: targets 자리 '{pos}'")
                for j in jamo:
                    if j not in JAMO:
                        errors.append(f"{rid}: targets에 알 수 없는 음소 '{j}'")
                    targets.append(f"{j}@{pos}")

        phenomena = uniq(p for r in art_rows for p in r["phenomena"])
        text = "\n".join(line.rstrip() for line in src[art].strip().splitlines())
        search_text = "\n".join([
            "[현상] " + ", ".join(names[p] for p in phenomena),
            "[규칙] " + " / ".join(f"{r['where']}: {r['content']}" for r in art_rows),
            "[본문]",
            text,
        ])
        chunks.append({
            "chunk_id": f"{SOURCE_ID}:art{art:02d}",
            "parent_id": f"{SOURCE_ID}:ch{ch_no:02d}",
            "source_id": SOURCE_ID,
            "chunk_role": "rule",
            "locator": {"chapter": ch_no, "chapter_title": ch_title, "article": art},
            "cite_label": f"표준 발음법 제{art}항",
            "rule_ids": [r["id"] for r in art_rows],
            "rules": rules,
            "phenomena": phenomena,
            "requires": uniq(q for r in art_rows for q in r["requires"]),
            "target_phonemes": uniq(targets),
            "conditions": conditions,
            "has_exception": bool(exceptions) or any(re.search(r"-d\d+$", r["id"]) for r in art_rows),
            "exceptions": exceptions,
            "examples": examples,
            "error_origins": [] if phenomena == ["none"] else ["rule_not_applied"],
            "text": text,
            "search_text": search_text,
            "review_status": "draft",
            "schema_version": SCHEMA_VERSION,
        })

    # 산출물 점검
    all_ids = [rid for c in chunks for rid in c["rule_ids"]]
    if all_ids != row_ids:
        errors.append("청크의 rule_ids 합이 대응표와 다름")
    n_ex = sum(len(c["examples"]) for c in chunks)
    if n_ex != sum(len(r["examples"]) for r in rows):
        errors.append("청크의 예시 수가 대응표와 다름")
    for c in chunks:
        if not norm(c["text"]).startswith(f"제{c['locator']['article']}항"):
            errors.append(f"{c['chunk_id']}: text가 해당 항으로 시작하지 않음")

    if errors:
        print(f"실패 {len(errors)}건")
        for e in errors:
            print("  " + e)
        return 1

    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8", newline="\n") as f:
        for c in chunks:
            f.write(json.dumps(c, ensure_ascii=False) + "\n")
    with OUT_PARENTS.open("w", encoding="utf-8", newline="\n") as f:
        for n, title, arts in CHAPTERS:
            f.write(json.dumps({
                "chunk_id": f"{SOURCE_ID}:ch{n:02d}",
                "source_id": SOURCE_ID,
                "title": f"제{n}장 {title}",
                "cite_label": f"표준 발음법 제{n}장 {title}",
                "children": [f"{SOURCE_ID}:art{a:02d}" for a in arts],
            }, ensure_ascii=False) + "\n")

    n_cond = sum(len(c["conditions"]) + len(c["exceptions"]) for c in chunks)
    print(f"청크 {len(chunks)}개, 규칙 {len(all_ids)}개, 조건 {n_cond}개, 예시 {n_ex}개")
    print(f"조건 없는 청크: {[c['chunk_id'] for c in chunks if not c['conditions'] and not c['exceptions']]}")
    print(f"-> {OUT.relative_to(ROOT)}")
    print(f"-> {OUT_PARENTS.relative_to(ROOT)}")
    if warnings:
        print(f"\n조건-예시 불일치 경고 {len(warnings)}건")
        for w in warnings:
            print("  " + w)
    else:
        print("\n조건-예시 대조: 모든 예시에 맞는 조건 있음")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
