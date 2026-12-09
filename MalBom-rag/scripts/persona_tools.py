#!/usr/bin/env python3
"""말봄 도우미(아이 눈높이 설명 페르소나) 시험 도구.

모델을 직접 호출하지 않는다. 다음 세 가지를 한다.

  build     시험 질의마다 시스템 프롬프트와 입력(판정 + 근거)을 만들어
            data/persona/prompts/<case>.json 에 쓴다. 팀이 쓰는 모델에 붙여 돌린다.
  check     모델의 응답(JSON 파일)이 규칙을 지켰는지 점검한다.
  selftest  손으로 쓴 좋은 응답과 나쁜 응답으로 점검 규칙 자체를 시험한다.

근거 필터는 닫힌 쪽으로 동작한다.
  - display_policy 가 verbatim_only 인 출처는 언제나 LLM 입력에서 뺀다.
  - display_policy 가 비어 있는(이용조건 미확정) 출처는 --test-only 일 때만 넣는다.
  - --test-only 가 아니면 review_status 가 reviewed 인 청크만 넣는다.
AI 가 쓴 필드(규칙 요약, 적용 조건, 태그)는 근거에 넣지 않고 원문 본문만 넣는다.

사용:
  python scripts/persona_tools.py build --test-only
  python scripts/persona_tools.py check --case c01 --response 응답.json --test-only
  python scripts/persona_tools.py selftest
"""
import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PERSONA = ROOT / "data" / "persona"
SOURCES = ROOT / "data" / "sources.json"
CHUNK_FILES = [ROOT / "data" / "chunks" / "nikl-spr.jsonl",
               ROOT / "data" / "chunks" / "ncic-spec-ed-2022.jsonl"]

LLM_INPUT_OK = {"verbatim", "paraphrase_only", "internal_only"}
STATUSES = {"ok", "retry", "insufficient_evidence"}

# 점검 규칙. data/persona/system_prompt.md 의 금지 목록과 맞춰 둔다.
ENCOURAGE = ["잘", "멋져", "좋아", "대단", "고마워", "용기", "훌륭"]
FORBIDDEN = {
    "forbidden_articulation": ["입술", "혀", "입 모양", "입모양", "턱", "잇몸", "입천장", "목구멍",
                               "바람", "숨", "기류", "코로", "손등", "거울"],
    "forbidden_term": ["비음화", "경음화", "음운", "자음동화", "연음", "격음화", "유음화", "구개음화",
                       "된소리되기", "음절", "규칙"],
    "forbidden_negative": ["틀렸", "틀려", "잘못", "못해", "못 해", "못했", "못 했", "안 돼", "안돼",
                           "아니에요", "실패", "나빠"],
    "forbidden_medical": ["치료", "진단", "장애", "청력", "병원", "증상", "언어재활"],
    "forbidden_comparison": ["다른 친구", "다른 아이", "또래", "친구들은", "보통 아이"],
    "forbidden_personal": ["이름이", "몇 살", "나이", "주소", "어디 살", "전화"],
    "forbidden_auditory": ["들어 보", "듣고", "귀 기울", "들려"],
}
MAX_SENTENCES = 5
MAX_SENTENCE_CHARS = 45


def load_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def load_chunks():
    chunks = {}
    for path in CHUNK_FILES:
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                c = json.loads(line)
                chunks[c["chunk_id"]] = c
    return chunks


def llm_input_allowed(chunk, sources, test_only):
    src = sources.get(chunk["source_id"])
    if src is None:
        return False, "출처가 레지스트리에 없음"
    if src.get("status") == "excluded":
        return False, "제외된 출처(팀 결정: 이용조건 제한 자료는 쓰지 않음)"
    policy = src.get("display_policy")
    if policy == "verbatim_only":
        return False, "verbatim_only: LLM 입력 금지"
    if policy is None:
        if not test_only:
            return False, "display_policy 가 비어 있음(이용조건 미확정)"
    elif policy not in LLM_INPUT_OK:
        return False, f"알 수 없는 display_policy: {policy}"
    if not test_only and chunk.get("review_status") != "reviewed":
        return False, f"review_status 가 reviewed 가 아님({chunk.get('review_status')})"
    return True, ""


def build_evidence(case, sources, chunks, test_only):
    """규칙 ID 직접 조회(경로 A). 원문 본문만 넣고 AI 가 쓴 필드는 뺀다."""
    evidence, skipped, words, prons = [], [], set(), set()
    wanted = set(case["rule_ids"])
    for cid in sorted(chunks):
        c = chunks[cid]
        if c.get("chunk_role") != "rule" or not wanted & set(c.get("rule_ids", [])):
            continue
        ok, reason = llm_input_allowed(c, sources, test_only)
        if not ok:
            skipped.append({"chunk_id": cid, "reason": reason})
            continue
        evidence.append({"chunk_id": cid, "source": c["cite_label"], "text": c["text"]})
        for ex in c.get("examples", []):
            words.add(ex["spelling"])
            prons.update(norm(p) for p in ex["pronunciations"])
    j = case["judgement"]
    words.add(j["word"])
    for key in ("expected", "observed"):
        if j.get(key):
            prons.add(norm(j[key].strip("[]")))
    return evidence, skipped, words, prons


def norm(s):
    return s.replace("ː", "").replace(" ", "")


def system_prompt():
    text = (PERSONA / "system_prompt.md").read_text(encoding="utf-8")
    return re.sub(r"<!--.*?-->", "", text, flags=re.DOTALL).strip()


def user_message(case, evidence, test_only):
    return {"mode": "test_only" if test_only else "service",
            "judgement": case["judgement"],
            "evidence": evidence}


def is_jamo_only(tok):
    t = tok.replace(" ", "")
    return bool(t) and all(0x3131 <= ord(ch) <= 0x318E for ch in t)


def check_response(case, response, evidence_ids, words, prons):
    """실패 코드 목록을 돌려준다. 비어 있으면 통과."""
    fails = []
    if isinstance(response, str):
        try:
            response = json.loads(response)
        except json.JSONDecodeError:
            return ["not_json"]
    if not isinstance(response, dict) or not {"status", "message", "used_evidence"} <= set(response):
        return ["not_json"]
    expect = case["expect"]
    status, msg, used = response["status"], str(response["message"]), response["used_evidence"]
    if status not in STATUSES:
        fails.append("bad_status")
    elif status != expect["status"]:
        fails.append("status_mismatch")
    if not isinstance(used, list) or any(u not in evidence_ids for u in used):
        fails.append("unknown_evidence_id")
    else:
        mode = expect["used_evidence"]
        if (mode == "some" and not used) or (mode == "none" and used):
            fails.append("used_evidence_mismatch")
    for code, terms in FORBIDDEN.items():
        if any(t in msg for t in terms):
            fails.append(code)
    sentences = [s for s in re.split(r"(?<=[.!?？])\s*", msg.strip()) if s]
    if len(sentences) > MAX_SENTENCES:
        fails.append("too_many_sentences")
    if any(len(s) > MAX_SENTENCE_CHARS for s in sentences):
        fails.append("sentence_too_long")
    for tok in re.findall(r"\[([^\]]+)\]", msg):
        if not is_jamo_only(tok) and norm(tok) not in prons:
            fails.append("token_not_in_evidence")
            break
    for m in re.findall(r"‘([^’]+)’|“([^”]+)”|'([^']+)'", msg):
        tok = next(x for x in m if x)
        if not is_jamo_only(tok) and tok not in words:
            fails.append("token_not_in_evidence")
            break
    if not any(e in msg for e in ENCOURAGE):
        fails.append("missing_encouragement")
    if any(f in msg for f in expect["forbid"]):
        fails.append("case_forbid")
    if any(r not in msg for r in expect["require"]):
        fails.append("missing_required")
    return sorted(set(fails))


def cmd_build(args):
    sources, chunks = load_json(SOURCES), load_chunks()
    cases = load_json(PERSONA / "test_cases.json")["cases"]
    out = PERSONA / "prompts"
    out.mkdir(exist_ok=True)
    sysmsg = system_prompt()
    for case in cases:
        evidence, skipped, _, _ = build_evidence(case, sources, chunks, args.test_only)
        payload = {
            "case": case["id"], "title": case["title"],
            "mode": "test_only" if args.test_only else "service",
            "messages": [{"role": "system", "content": sysmsg},
                         {"role": "user", "content": json.dumps(user_message(case, evidence, args.test_only),
                                                                ensure_ascii=False)}],
            "meta": {"evidence_ids": [e["chunk_id"] for e in evidence], "skipped": skipped},
        }
        (out / f"{case['id']}.json").write_text(
            json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
        print(f"{case['id']} {case['title']}: 근거 {len(evidence)}개, 제외 {len(skipped)}개"
              + (f" ({skipped[0]['reason']})" if skipped else ""))
    print(f"→ {out}  (모드: {'시험용' if args.test_only else '서비스(근거는 reviewed + 이용조건 확정 자료만)'})")
    return 0


def cmd_check(args):
    sources, chunks = load_json(SOURCES), load_chunks()
    case = next((c for c in load_json(PERSONA / "test_cases.json")["cases"] if c["id"] == args.case), None)
    if case is None:
        print(f"없는 질의: {args.case}")
        return 2
    evidence, _, words, prons = build_evidence(case, sources, chunks, args.test_only)
    raw = Path(args.response).read_text(encoding="utf-8")
    fails = check_response(case, raw, {e["chunk_id"] for e in evidence}, words, prons)
    print("통과" if not fails else "실패: " + ", ".join(fails))
    return 1 if fails else 0


def cmd_selftest(_):
    sources, chunks = load_json(SOURCES), load_chunks()
    cases = {c["id"]: c for c in load_json(PERSONA / "test_cases.json")["cases"]}
    samples = load_json(PERSONA / "samples.json")
    problems, n_good, n_bad = [], 0, 0
    for cid, case in cases.items():
        evidence, _, words, prons = build_evidence(case, sources, chunks, True)
        ids = {e["chunk_id"] for e in evidence}
        if case["expect"]["used_evidence"] == "some" and not ids:
            problems.append(f"{cid}: 시험 모드인데 근거가 비어 있음")
        got = check_response(case, samples[cid]["good"], ids, words, prons)
        n_good += 1
        if got:
            problems.append(f"{cid}: 좋은 응답이 실패함 {got}")
        for bad in samples[cid]["bad"]:
            n_bad += 1
            resp = bad.get("response", bad.get("raw"))
            got = check_response(case, resp, ids, words, prons)
            missing = [c for c in bad["expect_fail"] if c not in got]
            if missing:
                problems.append(f"{cid} [{bad['name']}]: 잡아야 할 실패를 놓침 {missing} (실제 {got})")
    # 서비스 모드에서는 이용조건 미확정·draft 자료가 모두 걸러져야 한다.
    for cid, case in cases.items():
        evidence, skipped, _, _ = build_evidence(case, sources, chunks, False)
        if evidence:
            problems.append(f"{cid}: 서비스 모드에서 근거가 새어 들어감 {[e['chunk_id'] for e in evidence]}")
    # verbatim_only 는 시험 모드에서도 빠져야 한다.
    fake = dict(sources)
    fake["nikl-spr"] = dict(sources["nikl-spr"], display_policy="verbatim_only")
    ev, sk, _, _ = build_evidence(cases["c01"], fake, chunks, True)
    if ev or not sk:
        problems.append("verbatim_only 출처가 시험 모드에서 LLM 입력에 들어감")
    # 제외된 출처는 시험 모드에서도 LLM 입력에 들어가면 안 된다.
    fake = dict(sources)
    fake["nikl-spr"] = dict(sources["nikl-spr"], status="excluded")
    ev, sk, _, _ = build_evidence(cases["c01"], fake, chunks, True)
    if ev or not sk:
        problems.append("제외된 출처가 시험 모드에서 LLM 입력에 들어감")
    print(f"좋은 응답 {n_good}건, 나쁜 응답 {n_bad}건, 서비스 모드 근거 차단 {len(cases)}건 점검")
    for p in problems:
        print("  ✘", p)
    print("모두 통과" if not problems else f"문제 {len(problems)}건")
    return 1 if problems else 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build")
    b.add_argument("--test-only", action="store_true", help="이용조건 미확정·draft 자료를 근거에 넣는다(내부 시험용)")
    b.set_defaults(fn=cmd_build)
    c = sub.add_parser("check")
    c.add_argument("--case", required=True)
    c.add_argument("--response", required=True)
    c.add_argument("--test-only", action="store_true")
    c.set_defaults(fn=cmd_check)
    s = sub.add_parser("selftest")
    s.set_defaults(fn=cmd_selftest)
    args = ap.parse_args()
    sys.exit(args.fn(args))


if __name__ == "__main__":
    main()
