#!/usr/bin/env python3
"""docs/license-inquiry.md 4.1~4.3 의 문의문을 이메일에 붙여 넣을 수 있는 텍스트 파일로 내보낸다.

결과는 outbox/ 에 쓴다. outbox/ 는 .gitignore 대상이다. 이름·연락처를 채운 사본이 저장소에 올라가지 않게 하기 위해서다.
문의문을 고칠 때는 docs/license-inquiry.md 를 고치고 이 스크립트를 다시 실행한다. outbox 의 파일을 직접 고치지 않는다.
[프로젝트명], [담당자], [성함, 소속, 연락처] 는 outbox/contact.json 이 있으면 자동으로 채운다.
이 파일은 outbox/ 안에 있어 .gitignore 대상이므로 이름·이메일이 저장소에 올라가지 않는다.
파일이 없으면 [대괄호]가 그대로 남고, 남아 있으면 경고한다.

outbox/contact.json 형식 (UTF-8):
  {"project": "프로젝트 이름", "name": "담당자 이름", "signature": "성함 / 소속 / 연락처"}

문의문과 함께 국어음운론 검수 요청서(docs/phonology-review-brief.md)도 같은 방식으로
outbox/phonology-review-request.md 로 내보낸다. 먼저 보내는 짧은 1차 요청서(docs/phonology-review-brief-1st.md)는
outbox/phonology-review-request-1st.md 로 내보낸다.

사용: python scripts/export_inquiries.py
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "docs" / "license-inquiry.md"
BRIEF = ROOT / "docs" / "phonology-review-brief.md"
BRIEF_1ST = ROOT / "docs" / "phonology-review-brief-1st.md"
OUT = ROOT / "outbox"
CONTACT = OUT / "contact.json"
PLACEHOLDERS = {
    "[프로젝트명]": "project",
    "[담당자]": "name",
    "[성함, 소속, 연락처]": "signature",
}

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


def load_contact() -> dict[str, str]:
    """outbox/contact.json 을 읽는다. 없거나 잘못되면 빈 값으로 두고 안내한다."""
    if not CONTACT.exists():
        return {}
    try:
        data = json.loads(CONTACT.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        print(f"경고: {CONTACT.name} 을 읽지 못했다 ({e}). [대괄호]를 채우지 않는다.")
        return {}
    return {k: v for k, v in data.items() if isinstance(v, str) and v.strip()}


def fill(text: str, contact: dict[str, str]) -> str:
    for placeholder, key in PLACEHOLDERS.items():
        if key in contact:
            text = text.replace(placeholder, contact[key])
    return text


def left_over(text: str) -> list[str]:
    return [p for p in PLACEHOLDERS if p in text]


def main() -> int:
    text = SRC.read_text(encoding="utf-8")
    OUT.mkdir(exist_ok=True)
    contact = load_contact()
    pending = 0
    outputs = [(name, to_plain(section_body(text, header))) for header, name in SECTIONS]
    outputs.append(("phonology-review-request.md", BRIEF.read_text(encoding="utf-8")))
    outputs.append(("phonology-review-request-1st.md", BRIEF_1ST.read_text(encoding="utf-8")))
    for name, body in outputs:
        body = fill(body, contact)
        (OUT / name).write_text(body, encoding="utf-8", newline="\n")
        left = left_over(body)
        pending += len(left)
        print(f"{name}: {'채울 자리 ' + ', '.join(left) if left else '채울 자리 없음'}")
    print(f"→ {OUT}")
    if pending:
        print(f"경고: [대괄호] 자리를 채운 뒤에 보낸다. {CONTACT.name} 을 만들면 자동으로 채운다 (형식은 이 파일 맨 위 설명).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
