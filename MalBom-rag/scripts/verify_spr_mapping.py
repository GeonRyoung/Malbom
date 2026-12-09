"""docs/spr-mapping.md 를 원문(data/source/nikl-spr-2017-13.txt)과 대조한다.

검사 항목
  1. rule_id 가 중복 없이 있고, 제1~30항이 모두 표에 있다.
  2. phenomena / requires / 발음 열의 값이 통제 어휘에 있다.
  3. 표의 모든 예시가 해당 항의 원문에 글자 그대로 있다.
  4. 원문의 모든 예시가 표에 있다 (빠진 예시 없음).
  5. 3장 역색인이 2장 대응표와 일치한다.
  6. 예시가 원문과 같은 하위 규칙(본문·다만·붙임·번호 항목)에, 같은 순서로 들어 있다.

실행:  python scripts/verify_spr_mapping.py
"""
from __future__ import annotations

import io
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOC = ROOT / "docs" / "spr-mapping.md"
SRC = ROOT / "data" / "source" / "nikl-spr-2017-13.txt"

PHENOMENA = {
    "vowel_monophthong", "vowel_diphthong", "vowel_length",
    "coda_neutralization", "cluster_simplification",
    "h_aspiration", "h_fortis_s", "h_nasal", "h_deletion",
    "liaison", "liaison_after_neutral", "letter_name",
    "palatalization", "nasalization_obstruent", "nasalization_liquid",
    "lateralization", "place_assim_disallowed", "glide_insertion_allowed",
    "tensification", "n_insertion", "sai_siot", "none",
}
REQUIRES = {"phon", "morph", "lexical", "prosody"}
VARIANTS = {"단일", "복수", "불인정", "—"}

RULE_LINE = re.compile(r"^(제\d+항|다만|\[붙임|\d+\. |\* |\d\) |\(\d\))")
HANJA_PAREN = re.compile(r"\([一-鿿\-]+\)")


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", s.replace(" ", " ")).strip()


def load_source() -> dict[int, str]:
    text = SRC.read_text(encoding="utf-8")
    parts = re.split(r"^=== 제(\d+)항 ===$", text, flags=re.M)
    return {int(parts[i]): parts[i + 1] for i in range(1, len(parts), 2)}


def backticked(cell: str) -> list[str]:
    return re.findall(r"`([^`]+)`", cell)


def load_rows() -> list[dict]:
    doc = DOC.read_text(encoding="utf-8")
    body = doc.split("## 2. 대응표")[1].split("## 3. 태그별 역색인")[0]
    rows = []
    for line in body.splitlines():
        if not line.startswith("| `SPR-"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) != 7:
            raise SystemExit(f"열 수가 7이 아님: {line[:60]}")
        rid = backticked(cells[0])[0]
        rows.append({
            "id": rid,
            "article": int(re.match(r"SPR-(\d+)", rid).group(1)),
            "where": cells[1],
            "content": cells[2],
            "phenomena": backticked(cells[3]),
            "requires": backticked(cells[4]),
            "variant": cells[5],
            "examples": split_examples(cells[6]),
            "raw": line,
        })
    return rows


def split_examples(cell: str) -> list[str]:
    if cell == "—":
        return []
    cell = re.sub(r" ?\(\d\) ", ", ", cell)  # 예시 묶음 표시 (1) (2) 는 구분자로 취급
    return [e.strip() for e in cell.split(", ") if e.strip()]


def strip_outside_arrows(line: str) -> str:
    """대괄호 밖의 '→', '―' 뒤쪽(결과형)만 남긴다."""
    depth, cut = 0, 0
    for i, ch in enumerate(line):
        if ch == "[":
            depth += 1
        elif ch == "]":
            depth -= 1
        elif depth == 0 and ch in "→―":
            cut = i + 1
    return line[cut:].strip()


def source_examples(section: str) -> list[str]:
    out = []
    for raw in section.splitlines():
        line = norm(raw)
        if not line or line.startswith("#") or RULE_LINE.match(line):
            continue
        line = HANJA_PAREN.sub("", line)
        line = re.sub(r"\d\)$", "", line)  # 각주 번호
        out.append(strip_outside_arrows(line))
    return out


SEG_LINE = re.compile(r"^(제\d+항|다만|\[붙임|\d+\. )")


def source_segments(art: int, section: str) -> list[list[str]]:
    """원문을 본문·다만·붙임·번호 항목 단위로 나눠 각 단위의 예시 목록을 돌려준다.

    제20항만 예시 묶음 (1), (2)를 별도 단위로 본다 (SPR-20-1, SPR-20-2).
    """
    segs: list[list[str]] = []
    for raw in section.splitlines():
        line = norm(raw)
        if not line or line.startswith("#"):
            continue
        if SEG_LINE.match(line) or (art == 20 and re.match(r"^\(\d\)", line)):
            segs.append([])
            continue
        if RULE_LINE.match(line):
            continue
        line = re.sub(r"\d\)$", "", HANJA_PAREN.sub("", line))
        segs[-1].append(strip_outside_arrows(line))
    return segs


def expand_index_ids(cell: str, order: list[str]) -> set[str]:
    ids: set[str] = set()
    for a, b in re.findall(r"`(SPR-[^`]+)` ~ `(SPR-[^`]+)`", cell):
        ids.update(order[order.index(a): order.index(b) + 1])
    ids.update(re.findall(r"`(SPR-[^`]+)`", cell))
    return ids


def main() -> int:
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    src = load_source()
    rows = load_rows()
    errors: list[str] = []

    # 1. ID·항 범위
    ids = [r["id"] for r in rows]
    for rid, n in Counter(ids).items():
        if n > 1:
            errors.append(f"[1] rule_id 중복: {rid}")
    missing = sorted(set(range(1, 31)) - {r["article"] for r in rows})
    if missing:
        errors.append(f"[1] 표에 없는 항: {missing}")
    if sorted(src) != list(range(1, 31)):
        errors.append("[1] 원문 파일에 30개 항이 모두 있지 않음")

    # 2. 통제 어휘
    for r in rows:
        for p in r["phenomena"]:
            if p not in PHENOMENA:
                errors.append(f"[2] {r['id']}: 알 수 없는 phenomena '{p}'")
        for q in r["requires"]:
            if q not in REQUIRES:
                errors.append(f"[2] {r['id']}: 알 수 없는 requires '{q}'")
        if r["variant"] not in VARIANTS:
            errors.append(f"[2] {r['id']}: 알 수 없는 발음 값 '{r['variant']}'")
        if not r["phenomena"]:
            errors.append(f"[2] {r['id']}: phenomena 없음")

    # 3. 표의 예시 → 원문
    n_examples = 0
    for r in rows:
        section = norm(src[r["article"]])
        for ex in r["examples"]:
            n_examples += 1
            if norm(ex) not in section:
                errors.append(f"[3] {r['id']}: 원문 제{r['article']}항에 없는 예시 '{ex}'")

    # 4. 원문의 예시 → 표
    n_src = 0
    for art, section in src.items():
        art_rows = [r for r in rows if r["article"] == art]
        table_examples = {norm(e) for r in art_rows for e in r["examples"]}
        row_text = " ".join(r["raw"] for r in art_rows)
        for ex in source_examples(section):
            n_src += 1
            if ex in table_examples:
                continue
            if art in (2, 3) and ex in row_text:  # 자모 목록은 '규정 내용' 열에 있음
                continue
            errors.append(f"[4] 제{art}항: 표에 없는 원문 예시 '{ex}'")

    # 6. 예시가 올바른 하위 규칙(본문·다만·붙임)에 배정됐는지: 단위별 예시 목록이 순서까지 같아야 한다
    for art, section in src.items():
        if art in (2, 3):
            continue
        art_rows = [r for r in rows if r["article"] == art]
        segs = source_segments(art, section)
        if not segs[0] and art_rows[0]["id"] != f"SPR-{art}":
            segs = segs[1:]  # 본문이 안내문뿐인 항
        if len(segs) != len(art_rows):
            errors.append(f"[6] 제{art}항: 원문 단위 {len(segs)}개, 표의 규칙 {len(art_rows)}개")
            continue
        for seg, r in zip(segs, art_rows):
            if seg != [norm(e) for e in r["examples"]]:
                errors.append(f"[6] {r['id']}: 예시 목록이 원문의 해당 단위와 다름")

    # 5. 역색인
    doc = DOC.read_text(encoding="utf-8")
    index = doc.split("## 3. 태그별 역색인")[1].split("## 4.")[0]
    seen_tags = set()
    for line in index.splitlines():
        if not line.startswith("| `"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        tag = backticked(cells[0])[0]
        seen_tags.add(tag)
        listed = expand_index_ids(cells[2], ids)
        actual = {r["id"] for r in rows if tag in r["phenomena"]}
        for rid in sorted(actual - listed):
            errors.append(f"[5] 역색인 '{tag}'에 빠진 규칙: {rid}")
        for rid in sorted(listed - actual):
            errors.append(f"[5] 역색인 '{tag}'에 잘못 들어간 규칙: {rid}")
    used = {p for r in rows for p in r["phenomena"]}
    for tag in sorted(used - seen_tags):
        errors.append(f"[5] 역색인에 없는 태그: {tag}")

    # 요약
    req = Counter()
    for r in rows:
        if r["requires"] == ["phon"]:
            req["phon만"] += 1
        for q in r["requires"]:
            if q != "phon":
                req[f"{q} 포함"] += 1
    var = Counter(r["variant"] for r in rows)

    print(f"규칙 ID {len(rows)}개 / 항 {len({r['article'] for r in rows})}개")
    print(f"표의 예시 {n_examples}개, 원문 예시 줄 {n_src}개")
    print("requires:", dict(req))
    print("발음:", dict(var))
    print("복수:", ", ".join(r["id"] for r in rows if r["variant"] == "복수"))
    if errors:
        print(f"\n실패 {len(errors)}건")
        for e in errors:
            print("  " + e)
        return 1
    print("\n모든 검사 통과")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
