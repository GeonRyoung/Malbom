#!/usr/bin/env python3
"""docs/license-inquiry.md 4.1~4.3 의 문의문을 이메일에 붙여 넣을 수 있는 텍스트 파일로 내보낸다.

결과는 outbox/ 에 쓴다. outbox/ 는 .gitignore 대상이다. 이름·연락처를 채운 사본이 저장소에 올라가지 않게 하기 위해서다.
문의문을 고칠 때는 docs/license-inquiry.md 를 고치고 이 스크립트를 다시 실행한다. outbox 의 파일을 직접 고치지 않는다.
[대괄호]로 남은 자리는 보내기 전에 직접 채운다. 남아 있으면 경고한다.

사용: python scripts/export_inquiries.py
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "docs" / "license-inquiry.md"
OUT = ROOT / "outbox"

SECTIONS = [
    ("### 4.1", "q-a-b-c_국립국어원_한국어진흥과.txt"),
    ("### 4.2", "q-e_국립국어원_언어정보과.txt"),
    ("### 4.3", "q-d_한국교육과정평가원.txt"),
]


def section_body(text: str, header: str) -> list[str]:
    lines = text.splitlines()
    start = next(i for i, l in enumerate(lines) if l.startswith(header))
    out = []
    for l in lines[start + 1:]:
        if l.startswith("### ") or l.startswith("## ") or l.startswith("---"):
            break
        if l.startswith(">"):
            out.append(l[1:].lstrip() if l != ">" else "")
    return out


def to_plain(lines: list[str]) -> str:
    result = []
    for l in lines:
        if re.fullmatch(r"\|[-| ]+\|", l):  # 표의 구분선
            continue
        if l.startswith("|"):
            cells = [c.strip() for c in l.strip("|").split("|")]
            if cells[0] in ("방식",):  # 표 머리글
                continue
            result.append("- " + cells[0] + ": " + " ".join(cells[1:]))
            continue
        result.append(l.replace("**", ""))
    text = "\n".join(result).strip() + "\n"
    return re.sub(r"\n{3,}", "\n\n", text)


def main() -> int:
    text = SRC.read_text(encoding="utf-8")
    OUT.mkdir(exist_ok=True)
    pending = 0
    for header, name in SECTIONS:
        body = to_plain(section_body(text, header))
        (OUT / name).write_text(body, encoding="utf-8", newline="\n")
        left = sorted(set(re.findall(r"\[[^\]\n]{1,20}\]", body)))
        left = [x for x in left if x in ("[프로젝트명]", "[담당자]", "[성함, 소속, 연락처]")]
        pending += len(left)
        print(f"{name}: {'채울 자리 ' + ', '.join(left) if left else '채울 자리 없음'}")
    print(f"→ {OUT}")
    if pending:
        print("경고: [대괄호] 자리를 채운 뒤에 보낸다.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
