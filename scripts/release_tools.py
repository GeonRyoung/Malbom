"""단계별 켜기·끄기 목록(data/release/enabled.json) 점검.

이 파일에 없는 청크·항목은 색인하지 않는다(docs/release-plan.md 5.3). 이 스크립트는 목록에 적힌 항목이
그 단계의 진입 조건을 만족하는지 본다. 감수나 이용조건이 빠진 항목이 실수로 켜지는 일을 막는 것이 목적이다.

사용:
  python scripts/release_tools.py check      목록 점검 (실패가 있으면 종료 코드 1)
  python scripts/release_tools.py selftest   점검 규칙 자체 시험 (일부러 틀린 목록을 넣어 잡히는지 확인)

단계와 규칙
  internal-test  비공개 내부 시험(release-plan 3.5, 제안). 팀원만.
                 - 청크: rejected 가 아니고, 출처가 제외(excluded)가 아니어야 한다.
                   이용조건이 확정되지 않은 출처이면 그 출처에 대한 위험 감수 기록(risk_acceptance)과
                   단계 결정 기록(decision)이 있어야 한다.
                 - 조음 항목: reviewed 이어야 한다 (조음 조언은 자동 검증이 정확성을 보증하지 못한다).
  stage-1        규범·교육과정 기반(공개). 청크만. reviewed + 승인 1인 이상 + 이용조건 확정.
  stage-2        검토된 조음 항목(공개). 조음 항목만. reviewed + 승인 1인 이상 + own-artic 이용조건 확정.

검증하지 못하는 것: 위험 감수 결정이 타당한지, 이용조건의 법적 해석. 이는 사람이 정한다.
"""
from __future__ import annotations

import io
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENABLED = ROOT / "data" / "release" / "enabled.json"
SOURCES = ROOT / "data" / "sources.json"
CHUNK_DIR = ROOT / "data" / "chunks"
ENTRY_DIR = ROOT / "data" / "articulation" / "entries"

STAGES = ("internal-test", "stage-1", "stage-2")
DISPLAY_POLICIES = {"verbatim", "verbatim_only", "paraphrase_only", "internal_only"}  # docs/metadata-schema.md 2.2
OWN_SOURCE = "own-artic"
REVIEW_MIN = 1  # 해당 분야 전문가 1인 (docs/metadata-schema.md 3.1-1, 팀 결정 2026-11-17)

Result = tuple[str, "bool | None", str]  # (점검 이름, ok|warn(None)|fail, 설명)


def source_gate(s: dict) -> bool:
    """이용조건이 확정된 출처인가 (check_all.py 7 의 gate 와 같은 기준 + display_policy 값 검사)."""
    if not s or s.get("status") == "excluded":
        return False
    return bool(s.get("license")) and s.get("display_policy") in DISPLAY_POLICIES and s.get("commercial_use") is not None


def chunk_reviewers(c: dict) -> int:
    by = c.get("reviewed_by")
    who = {by} if isinstance(by, str) and by else set(by) if isinstance(by, list) else set()
    return len(who)


def definition_only(c: dict) -> bool:
    """목록·정의만 있는 규범 청크인가 (표준 발음법 제1~3항: 총칙, 자음 19개, 모음 21개).

    음소와 연결된 대상(target_phonemes)도, 음운 현상(phenomena)도, 적용 조건도 없어서 이런 청크는
    어떤 음소 질의에든 "ㄴ은 한국어의 자음이다" 같은 말밖에 뒷받침하지 못한다. 설명 근거로 켜지 않는다."""
    return (c.get("chunk_role") == "rule" and c.get("phenomena") == ["none"]
            and not c.get("target_phonemes") and not c.get("conditions"))


def entry_approvals(e: dict) -> int:
    return sum(1 for r in e.get("review", {}).get("reviews", []) if r.get("result") == "approve")


def validate(enabled: dict, src: dict, chunks: list[dict], entries: list[dict]) -> list[Result]:
    out: list[Result] = []
    chunk_by_id = {c["chunk_id"]: c for c in chunks}
    entry_by_id = {e["id"]: e for e in entries}

    unknown = sorted(k for k in enabled if k not in STAGES and not k.startswith("_") and k != "schema")
    out.append(("단계 이름", not unknown, "정의된 단계만 있음" if not unknown else f"알 수 없는 키(오타?): {unknown} (허용: {list(STAGES)})"))

    for stage in STAGES:
        sec = enabled.get(stage)
        if not isinstance(sec, dict):
            out.append((f"{stage}", False, "단계 항목이 없음"))
            continue
        items = sec.get("items", [])
        if not isinstance(items, list) or not all(isinstance(i, str) for i in items):
            out.append((f"{stage}: items", False, "items 는 문자열 목록이어야 함"))
            continue
        dup = sorted({i for i in items if items.count(i) > 1})
        problems: list[str] = []
        if dup:
            problems.append(f"중복: {dup}")
        used_sources: set[str] = set()
        for item in items:
            is_chunk, is_entry = item in chunk_by_id, item in entry_by_id
            if is_chunk and is_entry:
                problems.append(f"{item}: 청크와 항목 id 가 겹침")
                continue
            if not is_chunk and not is_entry:
                problems.append(f"{item}: 존재하지 않는 id")
                continue
            sid = chunk_by_id[item]["source_id"] if is_chunk else OWN_SOURCE
            s = src.get(sid)
            if s is None:
                problems.append(f"{item}: 출처 {sid} 가 레지스트리에 없음")
                continue
            if s.get("status") == "excluded":
                problems.append(f"{item}: 출처 {sid} 는 제외 결정(excluded)이라 켤 수 없음")
                continue
            used_sources.add(sid)

            if is_entry:  # 조음 항목: 어느 단계든 reviewed 가 필요하다
                st = entry_by_id[item].get("review", {}).get("status")
                if st != "reviewed":
                    problems.append(f"{item}: 조음 항목은 reviewed 여야 함 (지금 {st})")
                elif entry_approvals(entry_by_id[item]) < REVIEW_MIN:
                    problems.append(f"{item}: reviewed 인데 승인한 감수자가 없음")
                if stage == "stage-1":
                    problems.append(f"{item}: stage-1 에는 청크만 켠다 (조음 항목은 stage-2)")
            else:
                c = chunk_by_id[item]
                st = c.get("review_status")
                if definition_only(c):
                    problems.append(f"{item}: 목록·정의만 있는 청크라 설명 근거로 켤 수 없음 (음소·현상·조건이 없음)")
                if stage == "stage-2":
                    problems.append(f"{item}: stage-2 에는 조음 항목만 켠다 (청크는 stage-1)")
                if stage == "internal-test":
                    if st == "rejected":
                        problems.append(f"{item}: rejected 청크는 켤 수 없음")
                else:
                    if st != "reviewed":
                        problems.append(f"{item}: reviewed 여야 함 (지금 {st})")
                    elif chunk_reviewers(c) < REVIEW_MIN:
                        problems.append(f"{item}: reviewed 인데 승인한 검수자가 없음")

            if stage != "internal-test" and not source_gate(s):
                miss = [k for k in ("license", "display_policy", "commercial_use") if s.get(k) in (None, "")]
                bad = [] if s.get("display_policy") in (None, "") or s.get("display_policy") in DISPLAY_POLICIES else ["display_policy 값"]
                problems.append(f"{item}: 출처 {sid} 의 이용조건 미확정 ({', '.join(miss + bad)})")

        if stage == "internal-test":
            acc = sec.get("risk_acceptance", {})
            acc = acc if isinstance(acc, dict) else {}
            need = sorted(sid for sid in used_sources if not source_gate(src[sid]))
            for sid in need:
                a = acc.get(sid)
                if not (isinstance(a, dict) and a.get("decided_at") and a.get("basis")):
                    problems.append(f"출처 {sid}: 이용조건 미확정인데 위험 감수 기록(decided_at, basis)이 없음")
            if items and not (isinstance(sec.get("decision"), dict) and sec["decision"].get("decided_at") and sec["decision"].get("ref")):
                problems.append("단계 결정 기록(decision.decided_at, decision.ref)이 없음")
            stale = sorted(sid for sid in acc if sid not in src or src[sid].get("status") == "excluded")
            if stale:
                problems.append(f"위험 감수 기록이 없는 출처이거나 제외된 출처를 가리킴: {stale}")

        out.append((f"{stage}: 켜진 항목 {len(items)}개", not problems,
                    "진입 조건 충족" if not problems else "; ".join(problems[:6]) + (f" … 외 {len(problems) - 6}건" if len(problems) > 6 else "")))
    return out


def load_real() -> tuple[dict, dict, list[dict], list[dict]]:
    enabled = json.loads(ENABLED.read_text(encoding="utf-8"))
    src = json.loads(SOURCES.read_text(encoding="utf-8"))
    chunk_files = sorted(p for p in CHUNK_DIR.glob("*.jsonl") if not p.name.endswith(".parents.jsonl"))
    chunks = [json.loads(l) for p in chunk_files for l in p.read_text(encoding="utf-8").splitlines() if l.strip()]
    entries = [json.loads(p.read_text(encoding="utf-8")) for p in sorted(ENTRY_DIR.glob("*.json"))]
    return enabled, src, chunks, entries


# ---------- 자체 시험 ----------

def _fixture() -> tuple[dict, list[dict], list[dict]]:
    src = {
        "open": {"license": "L", "display_policy": "verbatim", "commercial_use": False},
        "unsettled": {"license": "L", "display_policy": None, "commercial_use": None},
        "gone": {"license": "L", "display_policy": None, "status": "excluded"},
        OWN_SOURCE: {"license": "own", "display_policy": "verbatim", "commercial_use": False},
    }
    chunks = [
        {"chunk_id": "open:rev", "source_id": "open", "review_status": "reviewed", "reviewed_by": "r1"},
        {"chunk_id": "open:rev-nobody", "source_id": "open", "review_status": "reviewed"},
        {"chunk_id": "open:draft", "source_id": "open", "review_status": "draft"},
        {"chunk_id": "unsettled:rev", "source_id": "unsettled", "review_status": "reviewed", "reviewed_by": "r1"},
        {"chunk_id": "unsettled:draft", "source_id": "unsettled", "review_status": "draft"},
        {"chunk_id": "unsettled:rej", "source_id": "unsettled", "review_status": "rejected"},
        {"chunk_id": "gone:rev", "source_id": "gone", "review_status": "reviewed", "reviewed_by": "r1"},
        {"chunk_id": "open:list", "source_id": "open", "review_status": "reviewed", "reviewed_by": "r1",
         "chunk_role": "rule", "phenomena": ["none"], "target_phonemes": [], "conditions": []},  # 자음 목록 같은 정의 청크
        {"chunk_id": "open:rule", "source_id": "open", "review_status": "reviewed", "reviewed_by": "r1",
         "chunk_role": "rule", "phenomena": ["coda_neutralization"], "target_phonemes": ["ㄱ@coda"], "conditions": [{}]},
    ]
    entries = [
        {"id": "art-ok", "review": {"status": "reviewed", "reviews": [{"result": "approve"}]}},
        {"id": "art-draft", "review": {"status": "draft", "reviews": []}},
        {"id": "art-noapprove", "review": {"status": "reviewed", "reviews": []}},
    ]
    return src, chunks, entries


def _empty() -> dict:
    return {"schema": 1, "internal-test": {"decision": None, "risk_acceptance": {}, "items": []},
            "stage-1": {"items": []}, "stage-2": {"items": []}}


def selftest() -> int:
    src, chunks, entries = _fixture()
    good_decision = {"decided_at": "2026-01-01", "ref": "test"}
    good_acc = {"decided_at": "2026-01-01", "basis": "test"}

    def build(**stages) -> dict:
        e = _empty()
        for k, v in stages.items():
            e[k.replace("_", "-")].update(v)
        return e

    cases: list[tuple[str, dict, bool]] = [  # (설명, 목록, 통과해야 하는가)
        ("빈 목록", _empty(), True),
        ("stage-1: reviewed·승인·이용조건 확정", build(stage_1={"items": ["open:rev"]}), True),
        ("stage-1: draft 청크", build(stage_1={"items": ["open:draft"]}), False),
        ("stage-1: 승인 검수자 없음", build(stage_1={"items": ["open:rev-nobody"]}), False),
        ("stage-1: 이용조건 미확정 출처", build(stage_1={"items": ["unsettled:rev"]}), False),
        ("stage-1: 제외된 출처", build(stage_1={"items": ["gone:rev"]}), False),
        ("stage-1: 조음 항목", build(stage_1={"items": ["art-ok"]}), False),
        ("stage-2: reviewed 조음 항목", build(stage_2={"items": ["art-ok"]}), True),
        ("stage-2: draft 조음 항목", build(stage_2={"items": ["art-draft"]}), False),
        ("stage-2: 승인 없는 reviewed 조음 항목", build(stage_2={"items": ["art-noapprove"]}), False),
        ("stage-2: 청크", build(stage_2={"items": ["open:rev"]}), False),
        ("internal-test: 기록 없이 이용조건 미확정 draft", build(internal_test={"items": ["unsettled:draft"]}), False),
        ("internal-test: 위험 감수 기록만 있고 단계 결정 없음",
         build(internal_test={"items": ["unsettled:draft"], "risk_acceptance": {"unsettled": good_acc}}), False),
        ("internal-test: 단계 결정만 있고 위험 감수 기록 없음",
         build(internal_test={"items": ["unsettled:draft"], "decision": good_decision}), False),
        ("internal-test: 두 기록이 있는 draft",
         build(internal_test={"items": ["unsettled:draft"], "decision": good_decision, "risk_acceptance": {"unsettled": good_acc}}), True),
        ("internal-test: rejected 청크",
         build(internal_test={"items": ["unsettled:rej"], "decision": good_decision, "risk_acceptance": {"unsettled": good_acc}}), False),
        ("internal-test: 제외된 출처",
         build(internal_test={"items": ["gone:rev"], "decision": good_decision, "risk_acceptance": {"gone": good_acc}}), False),
        ("internal-test: draft 조음 항목", build(internal_test={"items": ["art-draft"], "decision": good_decision}), False),
        ("internal-test: 이용조건이 확정된 출처는 위험 감수 기록 불필요",
         build(internal_test={"items": ["open:draft"], "decision": good_decision}), True),
        ("stage-1: 목록·정의만 있는 청크(reviewed여도)", build(stage_1={"items": ["open:list"]}), False),
        ("stage-1: 음소·현상·조건이 있는 규칙 청크", build(stage_1={"items": ["open:rule"]}), True),
        ("internal-test: 목록·정의만 있는 청크",
         build(internal_test={"items": ["open:list"], "decision": good_decision}), False),
        ("internal-test: 음소·현상·조건이 있는 규칙 청크",
         build(internal_test={"items": ["open:rule"], "decision": good_decision}), True),
        ("존재하지 않는 id", build(stage_1={"items": ["open:nope"]}), False),
        ("중복 id", build(stage_1={"items": ["open:rev", "open:rev"]}), False),
        ("단계 이름 오타", {**_empty(), "stage1": {"items": []}}, False),
        ("단계 항목 누락", {k: v for k, v in _empty().items() if k != "stage-2"}, False),
    ]
    fails = 0
    for desc, enabled, should_pass in cases:
        res = validate(enabled, src, chunks, entries)
        passed = all(ok for _, ok, _ in res)
        good = passed == should_pass
        fails += not good
        print(f"  {'✔' if good else '✘'} {desc} — {'통과해야 함' if should_pass else '실패해야 함'} / 실제 {'통과' if passed else '실패'}")
    print(f"자체 시험 {len(cases)}건, 어긋남 {fails}건")
    return 1 if fails else 0


def check() -> int:
    if not ENABLED.exists():
        print(f"✘ {ENABLED.relative_to(ROOT)} 가 없음")
        return 1
    res = validate(*load_real())
    for name, ok, detail in res:
        print(f"  {'✔' if ok else '✘'} {name} — {detail}")
    bad = sum(1 for _, ok, _ in res if not ok)
    print(f"출시 목록 점검 {len(res)}건, 실패 {bad}건")
    return 1 if bad else 0


def main() -> int:
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "check":
        return check()
    if cmd == "selftest":
        return selftest()
    print(__doc__)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
