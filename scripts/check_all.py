"""데이터베이스(청크·출처·조음 항목·평가 질의) 통합 점검.

실행:  python scripts/check_all.py
종료 코드: 실패가 하나라도 있으면 1. 경고(⚠)는 실패가 아니다.

점검 묶음
  1. 원문      원문 파일의 해시가 출처 레지스트리와 같은가
  2. 대응표    docs/spr-mapping.md 가 원문과 일치하는가 (verify_spr_mapping.py)
  3. 재현성    청크·계획표·평가 질의를 다시 생성하면 저장된 파일과 같은가 (생성 후 원상 복구)
  4. 청크      id 중복, 출처·부모 연결, 규칙 ID 중복
  5. 조음 항목 항목이 계획표·청크와 맞는가 (articulation_tools.py validate)
  6. 출처      출처 레지스트리의 필수 항목과 색인 가능 여부
  7. 색인 가능 이용조건이 확정되고 감수를 통과한 청크가 몇 개인가 (색인에 넣을 수 있는 자료)
  8. 출시 목록 data/release/enabled.json 에 켜진 항목이 단계 진입 조건을 만족하는가 (release_tools.py)
  9. 근거 묶음 규칙 ID 조회로 만든 근거 묶음이 필드 규칙·출처 정책 규칙을 지키는가 (evidence.py 자체 시험)

검증하지 못하는 것: 조음 설명의 정확성, 규칙 적용 환경의 정확성, 이용조건의 법적 해석. 이는 사람이 확인한다.
"""
from __future__ import annotations

import hashlib
import io
import json
import subprocess
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import release_tools  # noqa: E402  (scripts/ 의 같은 묶음)

ROOT = Path(__file__).resolve().parent.parent
PY = sys.executable
SOURCES = ROOT / "data" / "sources.json"
CHUNKS = ROOT / "data" / "chunks" / "nikl-spr.jsonl"
PARENTS = ROOT / "data" / "chunks" / "nikl-spr.parents.jsonl"
ENTRIES = ROOT / "data" / "articulation" / "entries"

REQUIRED_SOURCE_FIELDS = ["title", "publisher", "source_type", "authority", "version", "license",
                          "license_checked_at", "display_policy", "file", "file_hash"]
DISPLAY_POLICIES = {"verbatim", "verbatim_only", "paraphrase_only", "internal_only"}  # docs/metadata-schema.md 2.2
results: list[tuple[str, str, str, str]] = []  # (묶음, 점검, 상태 ok|fail|warn, 설명)


def rec(group: str, name: str, ok: bool | None, detail: str = "") -> None:
    results.append((group, name, "ok" if ok else "warn" if ok is None else "fail", detail))


def sha256(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def run(script: str, *args: str) -> tuple[int, str]:
    r = subprocess.run([PY, str(ROOT / "scripts" / script), *args], capture_output=True, text=True, encoding="utf-8", cwd=ROOT)
    lines = [l for l in (r.stdout + r.stderr).strip().splitlines() if l.strip()]
    return r.returncode, lines[-1] if lines else ""


def norm(b: bytes) -> bytes:
    return b.replace(b"\r\n", b"\n")


def regen(group: str, name: str, script: str, files: list[Path]) -> None:
    """스크립트를 다시 실행해 결과 파일이 저장된 것과 같은지 본다. 다르면 원래 파일로 되돌린다."""
    before = {f: f.read_bytes() if f.exists() else None for f in files}
    rc, last = run(script)
    after = {f: f.read_bytes() if f.exists() else None for f in files}
    same = all(before[f] is not None and after[f] is not None and norm(before[f]) == norm(after[f]) for f in files)
    if not same:
        for f, b in before.items():
            if b is not None:
                f.write_bytes(b)
    rec(group, name, rc == 0 and same,
        f"{last}" if rc == 0 and same else ("스크립트 실패: " + last if rc != 0 else "다시 생성하면 저장된 파일과 달라짐 (파일은 원상 복구함)"))


# reviewed 로 바꾸는 데 필요한 승인 인원: 해당 분야 전문가 1인 (docs/metadata-schema.md 3.1-1, 팀 결정 2026-11-17)
REVIEW_MIN = 1


def review_shortfall(chunks: list[dict]) -> list[str]:
    """reviewed 인데 승인한 검수자가 요건보다 적은 청크의 id 를 돌려준다."""
    short = []
    for c in chunks:
        if c.get("review_status") != "reviewed":
            continue
        by = c.get("reviewed_by")
        who = {by} if isinstance(by, str) and by else set(by) if isinstance(by, list) else set()
        if len(who) < REVIEW_MIN:
            short.append(f"{c['chunk_id']}(승인 {len(who)}/{REVIEW_MIN})")
    return short


def main() -> int:
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    src = json.loads(SOURCES.read_text(encoding="utf-8"))
    # 청크 파일은 출처마다 하나. 장(章) 레코드(.parents.jsonl)는 따로 읽는다
    chunk_files = sorted(p for p in CHUNKS.parent.glob("*.jsonl") if not p.name.endswith(".parents.jsonl"))
    chunks = [json.loads(l) for p in chunk_files for l in p.read_text(encoding="utf-8").splitlines() if l.strip()]
    parents = [json.loads(l) for l in PARENTS.read_text(encoding="utf-8").splitlines() if l.strip()]
    rule_chunks = [c for c in chunks if c["chunk_role"] == "rule"]

    # 1. 원문
    for sid, s in src.items():
        f = ROOT / s["file"] if s.get("file") else None
        if f is None:
            continue
        want = (s.get("file_hash") or "").replace("sha256:", "")
        if f.exists() and not want:
            # 해시를 등록하지 않은 출처. 계속 바뀌는 목록 파일(조음 계획표)이면 정상, 아니면 경고
            rec("1 원문", f"{sid}: {s['file']}", None,
                "계속 갱신되는 계획표라 해시를 등록하지 않음" if sid == "own-artic" else "해시가 등록되어 있지 않음")
        elif f.exists():
            ok = sha256(f) == want
            rec("1 원문", f"{sid}: {s['file']}", ok,
                f"해시 일치 ({want[:8]}…)" if ok else f"해시 불일치 (실제 {sha256(f)[:8]}…, 등록 {want[:8]}…)")
        elif s["file"].startswith("data/raw/"):
            rec("1 원문", f"{sid}: {s['file']}", None, "이 컴퓨터에 파일이 없음 (원본 PDF는 저장소에 넣지 않는다. README에서 받는 방법 참고)")
        else:
            rec("1 원문", f"{sid}: {s['file']}", False, "파일이 없음")

    # 2. 대응표
    rc, last = run("verify_spr_mapping.py")
    rec("2 대응표", "docs/spr-mapping.md ↔ 원문 (예시 전수 대조)", rc == 0, last)
    rc, last = run("verify_ncic_excerpts.py")
    skipped = rc == 0 and "건너뜀" in last
    rec("2 대응표", "교육과정 고시 발췌 ↔ 원본 PDF 텍스트 (글자 단위)", None if skipped else rc == 0,
        last + (" — data/extracted/ncic/byeolchaek2.txt 를 만들면 대조된다(README 참고)" if skipped else ""))

    # 3. 재현성
    regen("3 재현성", "청크 다시 생성", "build_spr_chunks.py", [CHUNKS, PARENTS])
    regen("3 재현성", "교육과정 고시 청크 다시 생성", "build_curriculum_chunks.py", [CHUNKS.parent / "ncic-spec-ed-2022.jsonl"])
    regen("3 재현성", "조음 계획표 다시 생성", "plan_articulation.py", [ROOT / "data" / "articulation" / "plan.csv"])
    regen("3 재현성", "평가 질의 다시 생성", "build_eval_queries.py", [ROOT / "data" / "eval" / "queries.jsonl"])

    # 4. 청크
    ids = [c["chunk_id"] for c in chunks]
    rec("4 청크", "chunk_id 중복 없음", len(ids) == len(set(ids)), f"{len(ids)}개")
    rules = [r for c in chunks for r in c["rule_ids"]]
    rec("4 청크", "rule_id 중복 없음", len(rules) == len(set(rules)), f"{len(rules)}개")
    bad_src = sorted({c["source_id"] for c in chunks} - set(src))
    rec("4 청크", "모든 청크의 source_id가 출처 레지스트리에 있음", not bad_src, "" if not bad_src else f"없는 출처: {bad_src}")
    pmap = {p["chunk_id"]: p for p in parents}
    with_parent = [c for c in chunks if c.get("parent_id")]
    bad_par = [c["chunk_id"] for c in with_parent if c["parent_id"] not in pmap or c["chunk_id"] not in pmap[c["parent_id"]]["children"]]
    rec("4 청크", "부모(장) 연결이 양방향으로 맞음", not bad_par, f"{len(with_parent)}개 청크, {len(parents)}개 장" if not bad_par else f"어긋남: {bad_par[:5]}")
    bad_txt = [c["chunk_id"] for c in rule_chunks if not c["text"].lstrip().startswith(f"제{c['locator']['article']}항")]
    rec("4 청크", "규범 청크의 본문이 해당 항으로 시작함", not bad_txt, f"{len(rule_chunks)}개" if not bad_txt else f"{bad_txt[:5]}")
    bad_cur = [c["chunk_id"] for c in chunks if c["chunk_role"] in ("standard", "guideline") and (not c["text"].strip() or not c["locator"].get("pdf_pages"))]
    rec("4 청크", "교육과정 청크에 본문과 쪽 번호가 있음", not bad_cur,
        f"{sum(c['chunk_role'] in ('standard', 'guideline') for c in chunks)}개" if not bad_cur else f"{bad_cur[:5]}")
    no_ex = [c["chunk_id"] for c in rule_chunks if not c["examples"]]
    rec("4 청크", "예시가 없는 규범 청크", None if no_ex else True, f"{len(no_ex)}개: {no_ex}" if no_ex else "")
    no_cond = [c["chunk_id"] for c in rule_chunks if not c["conditions"] and not c["exceptions"]]
    rec("4 청크", "적용 조건이 없는 청크 (총칙·목록·음의 길이)", None if no_cond else True, f"{len(no_cond)}개: {no_cond}" if no_cond else "")

    short = review_shortfall(chunks)
    n_rev = sum(c.get("review_status") == "reviewed" for c in chunks)
    rec("4 청크", "reviewed 청크에 승인한 전문가가 있음 (1인 이상)", not short,
        f"reviewed {n_rev}개, 승인 요건 충족" if not short else f"요건 미달: {short[:5]}")

    # 5. 조음 항목
    rc, last = run("articulation_tools.py", "validate")
    rec("5 조음 항목", "항목 ↔ 계획표·청크 (articulation_tools.py validate)", rc == 0, last)
    entries = [json.loads(p.read_text(encoding="utf-8")) for p in sorted(ENTRIES.glob("*.json"))]
    st = Counter(e["review"]["status"] for e in entries)
    rec("5 조음 항목", "감수를 통과한 항목 (reviewed)", True if st.get("reviewed") else None,
        f"작성 {len(entries)}개 / 상태 {dict(st)}")

    # 6. 출처
    for sid, s in src.items():
        if s.get("status") == "excluded":  # 팀이 쓰지 않기로 한 출처: 이용조건 필드를 채울 필요 없음
            rec("6 출처", f"{sid}: 제외 결정", bool(s.get("excluded_reason")),
                f"{s.get('excluded_at')} — 쓰지 않음" if s.get("excluded_reason") else "status 가 excluded 인데 excluded_reason 이 없음")
            continue
        missing = [k for k in REQUIRED_SOURCE_FIELDS if s.get(k) in (None, "")]
        rec("6 출처", f"{sid}: 필수 항목", None if missing else True,
            f"비어 있음: {missing}" if missing else "모두 채워짐")
        pol = s.get("display_policy")
        if pol is not None:  # 값이 있으면 정의된 값이어야 한다 (오타가 이용조건 규칙을 무력화하지 않도록)
            rec("6 출처", f"{sid}: display_policy 값", pol in DISPLAY_POLICIES,
                f"{pol}" if pol in DISPLAY_POLICIES else f"'{pol}'은 정의되지 않은 값 (허용: {sorted(DISPLAY_POLICIES)})")

    # 7. 색인 가능
    def gate(sid: str) -> bool:
        s = src.get(sid, {})
        if s.get("status") == "excluded":
            return False
        return bool(s.get("license")) and bool(s.get("display_policy")) and s.get("commercial_use") is not None

    per_src: dict[str, Counter] = {}
    for c in chunks:
        per_src.setdefault(c["source_id"], Counter())[c["review_status"]] += 1
    for e in entries:
        per_src.setdefault("own-artic", Counter())[e["review"]["status"]] += 1
    indexable = 0
    for sid, cnt in per_src.items():
        ok_gate = gate(sid)
        n = cnt.get("reviewed", 0) if ok_gate else 0
        indexable += n
        why = []
        if not ok_gate:
            miss = [k for k in ("license", "display_policy", "commercial_use") if src.get(sid, {}).get(k) in (None, "")]
            why.append(f"이용조건 미확정({', '.join(miss)} 비어 있음)")
        if not cnt.get("reviewed"):
            why.append("감수 통과 0건")
        rec("7 색인 가능", f"{sid}: 청크·항목 {sum(cnt.values())}개", True if n else None,
            f"색인 가능 {n}개 / 상태 {dict(cnt)}" + (" — " + ", ".join(why) if why else ""))
    rec("7 색인 가능", "색인에 넣을 수 있는 청크 합계", True if indexable else None, f"{indexable}개")

    # 8. 출시 목록 (이 파일에 없는 청크·항목은 색인하지 않는다: docs/release-plan.md 5.3)
    if not release_tools.ENABLED.exists():
        rec("8 출시 목록", "data/release/enabled.json", False, "파일이 없음")
    else:
        enabled, rel_src, rel_chunks, rel_entries = release_tools.load_real()
        for name, ok, detail in release_tools.validate(enabled, rel_src, rel_chunks, rel_entries):
            rec("8 출시 목록", name, ok, detail)
        n_on = sum(len(enabled.get(s, {}).get("items", [])) for s in release_tools.STAGES)
        rec("8 출시 목록", "켜진 항목 합계", True if n_on else None, f"{n_on}개" + ("" if n_on else " (아직 아무것도 켜지 않음)"))
    rc, last = run("release_tools.py", "selftest")
    rec("8 출시 목록", "점검 규칙 자체 시험 (일부러 틀린 목록을 넣어 잡히는지)", rc == 0, last)

    # 9. 근거 묶음 (AI 작성 필드·verbatim_only 가 LLM 근거에 새지 않는가: release-plan G1-2)
    rc, last = run("evidence.py", "selftest")
    rec("9 근거 묶음", "필드 규칙·출처 정책 규칙·켜기 목록 자체 시험 (규칙을 일부러 어겨 보는 시험)", rc == 0, last)

    # 출력
    mark = {"ok": "✔", "fail": "✘", "warn": "⚠"}
    group = None
    for g, name, status, detail in results:
        if g != group:
            print(f"\n[{g}]")
            group = g
        print(f"  {mark[status]} {name}" + (f" — {detail}" if detail else ""))
    c = Counter(r[2] for r in results)
    print(f"\n요약: 통과 {c['ok']}, 경고 {c['warn']}, 실패 {c['fail']}")
    if c["fail"]:
        print("실패 항목이 있습니다. 위 ✘ 를 확인하세요.")
    return 1 if c["fail"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
