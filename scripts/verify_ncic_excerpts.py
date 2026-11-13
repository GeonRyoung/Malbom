"""교육과정 고시 발췌(data/source/ncic-spec-ed-2022-excerpts.json)를 원본 PDF 텍스트와 대조한다.

원본 텍스트(data/extracted/ncic/byeolchaek2.txt)는 저장소에 없고 로컬에서만 만든다.
  pdftotext -enc UTF-8 data/raw/ncic/ncic-2022-special-ed-byeolchaek2-2026-2.pdf data/extracted/ncic/byeolchaek2.txt
원본 텍스트가 없으면 대조를 건너뛰고 그 사실을 알린다(실패가 아님).

대조 방식: 공백을 모두 없앤 뒤 글자 단위로 비교한다.
  - 각 발췌가 해당 쪽에 그대로 있는가
  - 성취기준 문장은 "[코드]" 바로 뒤에 이어져 있는가 (코드와 문장이 짝이 맞는가)
  - 성취기준 해설의 첫 부분은 "[코드] 이 성취기준은 …"로 시작하는가
실행:  python scripts/verify_ncic_excerpts.py
"""
from __future__ import annotations

import io
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXC = ROOT / "data" / "source" / "ncic-spec-ed-2022-excerpts.json"
PDF_TEXT = ROOT / "data" / "extracted" / "ncic" / "byeolchaek2.txt"


def squash(s: str) -> str:
    return re.sub(r"\s+", "", s)


def main() -> int:
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    data = json.loads(EXC.read_text(encoding="utf-8"))
    items = data["items"]
    errors: list[str] = []

    # 원본 없이 확인할 수 있는 구조 점검
    ids = [i["id"] for i in items]
    if len(ids) != len(set(ids)):
        errors.append("발췌 id 중복")
    for it in items:
        if not it["segments"]:
            errors.append(f"{it['id']}: 발췌가 비어 있음")
        if it["kind"] == "standard" and not any(s["label"] == "standard" for s in it["segments"]):
            errors.append(f"{it['id']}: 성취기준 문장 없음")
        if it["kind"] == "guideline" and not all(s["label"] == "guideline" for s in it["segments"]):
            errors.append(f"{it['id']}: 유의점인데 label이 guideline이 아님")

    n_seg = sum(len(i["segments"]) for i in items)
    if not PDF_TEXT.exists():
        if errors:
            print("실패:", *errors, sep="\n  ")
            return 1
        print(f"발췌 {len(items)}개, 구간 {n_seg}개: 원본 텍스트가 없어 대조를 건너뜀 (구조만 확인)")
        return 0

    pages = [squash(p) for p in PDF_TEXT.read_text(encoding="utf-8").split("\f")]
    for it in items:
        code = it["code"]
        for k, seg in enumerate(it["segments"]):
            pn, txt = seg["pdf_page"], squash(seg["text"])
            if not (1 <= pn <= len(pages)):
                errors.append(f"{it['id']}: 없는 쪽 {pn}")
                continue
            page = pages[pn - 1]
            if txt not in page:
                errors.append(f"{it['id']}: PDF {pn}쪽에 발췌 {k + 1}번이 글자 그대로 없음")
                continue
            if seg["label"] == "standard" and code and f"[{code}]{txt}" not in page:
                errors.append(f"{it['id']}: 성취기준 문장이 [{code}] 바로 뒤에 있지 않음 (코드와 문장이 짝이 맞지 않음)")
            if seg["label"] == "commentary" and code and k == next(n for n, s in enumerate(it["segments"]) if s["label"] == "commentary"):
                if f"[{code}]{txt}" not in page:
                    errors.append(f"{it['id']}: 해설이 '[{code}] 이 성취기준은 …'으로 시작하지 않음")

    if errors:
        print(f"실패 {len(errors)}건")
        for e in errors:
            print("  " + e)
        return 1
    print(f"발췌 {len(items)}개, 구간 {n_seg}개를 원본 PDF 텍스트와 글자 단위로 대조: 모두 일치")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
