"""근거 묶음 만들기 (③ 검색 모듈의 첫 조각: 경로 A, 규칙 ID 직접 조회).

질의(docs/metadata-schema.md 8.1)의 target.rule_ids 로 켜진 청크를 직접 찾아 근거 묶음(8.3)을 만든다.
이 조각이 코드로 강제하는 것은 두 가지다 (docs/release-plan.md G1-2).

  1. 필드 규칙(4.2): 근거에는 원문에서 온 필드(text, cite_label, locator)만 넣는다.
     AI·프로젝트가 작성한 필드(규칙 요약, 현상 태그, 적용 조건, 예외, 주제 태그, 검색용 텍스트, 예시 배정)는
     근거 묶음에 넣지 않는다. 그래서 그 필드가 틀려도 틀린 문장이 LLM이나 사용자에게 나가지 않는다.
  2. 출처 정책 규칙(4.2-2): display_policy 가 verbatim_only 인 출처의 청크는 LLM 입력(evidence)에 넣지 않고
     원문 카드(quote_cards)로만 보낸다.

그리고 켜지지 않은 청크는 규칙 ID 가 맞아도 돌려주지 않는다(data/release/enabled.json, release-plan 5.3).
이 목록이 점검(release_tools.validate)을 통과하지 못하면 묶음을 만들지 않는다(닫힌 쪽으로 실패).

아직 없는 것: 경로 B(하이브리드 검색), 재정렬, 예외 해당 여부 판단(conflicts, exception_ambiguous),
설명 응답 검사(G1-3), 교육과정 성취기준 코드 매칭. 이 조각은 "규칙 ID 가 있을 때" 근거를 안전하게 모으는 것까지다.

사용:
  python scripts/evidence.py selftest                         규칙을 일부러 어겨 보며 자체 시험
  python scripts/evidence.py bundle --stage S --rule SPR-17   실제 켜진 목록으로 묶음을 만들어 출력
"""
from __future__ import annotations

import argparse
import io
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import release_tools  # noqa: E402

# 근거 항목에 허용하는 필드. 이 밖의 필드는 만들지도, 통과시키지도 않는다.
EVIDENCE_KEYS = {"chunk_id", "source_id", "role", "text", "cite_label", "locator", "display_policy", "match"}
CARD_KEYS = {"chunk_id", "source_id", "role", "text", "cite_label", "locator", "display_policy", "match"}
MATCH_KEYS = {"via", "rule_ids"}
# 근거에 들어가면 안 되는 청크 필드 (AI·프로젝트가 작성했거나 예시 배정 같은 해석이 섞인 것). 오류 설명용 목록이다.
AI_WRITTEN_FIELDS = {"rules", "phenomena", "requires", "conditions", "has_exception", "exceptions", "examples",
                     "topics", "target_phonemes", "error_origins", "search_text", "audience", "related_codes",
                     "usage", "note", "summary", "condition_matched", "exception_hit"}
LLM_POLICIES = {"verbatim", "paraphrase_only", "internal_only"}  # evidence 에 넣을 수 있는 출처 정책
STAGE_UNION = {"internal-test": ("internal-test",), "stage-1": ("stage-1",), "stage-2": ("stage-1", "stage-2")}


class Context:
    def __init__(self, stage: str, src: dict, chunks: list[dict], allowed: set[str]):
        self.stage = stage
        self.src = src
        self.by_id = {c["chunk_id"]: c for c in chunks}
        self.allowed = allowed
        self.rule_index: dict[str, list[str]] = {}  # rule_id -> 청크 id (켜진 것 여부와 무관, 진단용)
        for c in chunks:
            for rid in c.get("rule_ids", []):
                self.rule_index.setdefault(rid, []).append(c["chunk_id"])

    def policy(self, chunk: dict) -> str | None:
        return self.src.get(chunk["source_id"], {}).get("display_policy")


def make_context(stage: str, enabled: dict, src: dict, chunks: list[dict], entries: list[dict]) -> Context:
    """켜진 목록이 점검을 통과할 때만 만든다. 통과하지 못하면 ValueError (닫힌 쪽으로 실패)."""
    if stage not in STAGE_UNION:
        raise ValueError(f"알 수 없는 단계: {stage} (허용: {list(STAGE_UNION)})")
    bad = [f"{n}: {d}" for n, ok, d in release_tools.validate(enabled, src, chunks, entries) if not ok]
    if bad:
        raise ValueError("켜기·끄기 목록이 점검을 통과하지 못해 근거를 만들지 않는다: " + " | ".join(bad[:3]))
    allowed: set[str] = set()
    for st in STAGE_UNION[stage]:
        allowed |= set(enabled.get(st, {}).get("items", []))
    chunk_ids = {c["chunk_id"] for c in chunks}
    return Context(stage, src, chunks, allowed & chunk_ids)  # 조음 항목 id 는 이 조각(규범 조회)에서 쓰지 않는다


def _item(chunk: dict, matched: list[str]) -> dict:
    # 허용 필드만 명시적으로 복사한다. 청크에 어떤 필드가 더 있어도 여기서 걸러진다.
    return {
        "chunk_id": chunk["chunk_id"],
        "source_id": chunk["source_id"],
        "role": chunk["chunk_role"],
        "text": chunk["text"],
        "cite_label": chunk["cite_label"],
        "locator": chunk["locator"],
        "match": {"via": "rule_id", "rule_ids": matched},
    }


def build_bundle(query: dict, ctx: Context) -> dict:
    """질의 하나(음소 구간 하나)의 근거 묶음. 8.3 형식에서 AI 작성 필드를 뺀 것."""
    wanted = list(dict.fromkeys(query.get("target", {}).get("rule_ids", [])))
    per_chunk: dict[str, list[str]] = {}
    not_found, not_enabled = [], []
    for rid in wanted:
        ids = ctx.rule_index.get(rid, [])
        if not ids:
            not_found.append(rid)
            continue
        on = [i for i in ids if i in ctx.allowed]
        if not on:
            not_enabled.append(rid)
        for i in on:
            per_chunk.setdefault(i, []).append(rid)

    evidence, cards = [], []
    for cid, matched in per_chunk.items():
        chunk = ctx.by_id[cid]
        policy = ctx.policy(chunk)
        item = {**_item(chunk, matched), "display_policy": policy}
        (cards if policy == "verbatim_only" else evidence).append(item)

    bundle = {
        "segment_id": query.get("segment_id"),
        "stage": ctx.stage,
        "evidence": evidence,
        "quote_cards": cards,
        "insufficient": not evidence,  # 원문 카드가 있어도 설명 근거가 없으면 근거 부족 (8.3)
        "insufficient_reason": None if evidence else "no_rule_match",
        "conflicts": [],  # 예외·충돌 판단은 아직 구현하지 않음
        # 진단용. 설명 LLM 입력과 사용자 화면에 넘기지 않는다.
        "diagnostics": {"rule_ids_not_found": not_found, "rule_ids_not_enabled": not_enabled},
    }
    violations = check_bundle(bundle, ctx)
    if violations:
        raise AssertionError("근거 묶음이 규칙을 어김: " + "; ".join(violations))
    return bundle


def check_bundle(bundle: dict, ctx: Context) -> list[str]:
    """묶음이 필드 규칙·출처 정책 규칙·켜기 목록을 지키는지 본다. 어긴 것의 설명을 돌려준다."""
    out: list[str] = []
    for kind, keys in (("evidence", EVIDENCE_KEYS), ("quote_cards", CARD_KEYS)):
        for it in bundle.get(kind, []):
            cid = it.get("chunk_id", "?")
            extra = sorted(set(it) - keys)
            if extra:
                ai = sorted(set(extra) & AI_WRITTEN_FIELDS)
                out.append(f"{kind}[{cid}]: 허용되지 않은 필드 {extra}" + (f" (AI·프로젝트 작성 필드 {ai})" if ai else ""))
            m = it.get("match", {})
            if set(m) - MATCH_KEYS:
                out.append(f"{kind}[{cid}]: match 에 허용되지 않은 필드 {sorted(set(m) - MATCH_KEYS)}")
            chunk = ctx.by_id.get(cid)
            if chunk is None:
                out.append(f"{kind}[{cid}]: 존재하지 않는 청크")
                continue
            if cid not in ctx.allowed:
                out.append(f"{kind}[{cid}]: 이 단계({ctx.stage})에 켜지지 않은 청크")
            if it.get("text") != chunk["text"]:
                out.append(f"{kind}[{cid}]: text 가 원문과 다름")
            policy = ctx.policy(chunk)
            if it.get("display_policy") != policy:
                out.append(f"{kind}[{cid}]: display_policy 가 출처와 다름")
            if kind == "evidence" and policy == "verbatim_only":
                out.append(f"evidence[{cid}]: verbatim_only 출처는 LLM 입력에 넣을 수 없다 (원문 카드로만)")
            if kind == "evidence" and policy is not None and policy not in LLM_POLICIES:
                out.append(f"evidence[{cid}]: 정의되지 않은 display_policy {policy!r}")
            if kind == "quote_cards" and policy != "verbatim_only":
                out.append(f"quote_cards[{cid}]: verbatim_only 가 아닌 청크가 카드에 있음")
    both = {i["chunk_id"] for i in bundle.get("evidence", [])} & {i["chunk_id"] for i in bundle.get("quote_cards", [])}
    if both:
        out.append(f"evidence 와 quote_cards 에 같은 청크: {sorted(both)}")
    if bundle.get("insufficient") != (not bundle.get("evidence")):
        out.append("insufficient 가 evidence 기준이 아님")
    return out


# ---------- 자체 시험 ----------

def _fx() -> tuple[dict, list[dict], dict]:
    src = {
        "open": {"license": "L", "display_policy": "verbatim", "commercial_use": False},
        "para": {"license": "L", "display_policy": "paraphrase_only", "commercial_use": False},
        "card": {"license": "L", "display_policy": "verbatim_only", "commercial_use": False},
        "inner": {"license": "L", "display_policy": "internal_only", "commercial_use": False},
        "unsettled": {"license": "L", "display_policy": None, "commercial_use": None},
    }

    def ck(cid, sid, rules, text="원문 본문"):
        return {"chunk_id": cid, "source_id": sid, "chunk_role": "rule", "locator": {"article": 1}, "cite_label": "표기",
                "rule_ids": rules, "text": text, "review_status": "reviewed", "reviewed_by": "r1",
                # 아래는 AI·프로젝트가 작성한 필드. 근거에 새어 들어가면 안 된다.
                "rules": [{"summary": "AI 요약"}], "phenomena": ["x"], "requires": ["morph"], "conditions": [{"self": ["ㄷ"]}],
                "exceptions": ["예외"], "examples": [{"rule_id": rules[0] if rules else None}], "topics": ["t"],
                "search_text": "검색용", "target_phonemes": ["ㅈ@onset"], "error_origins": ["rule_not_applied"]}

    chunks = [ck("open:a", "open", ["R-1", "R-1-b"], "원문 A"), ck("para:a", "para", ["R-2"]), ck("card:a", "card", ["R-3"]),
              ck("inner:a", "inner", ["R-4"]), ck("open:off", "open", ["R-5"]), ck("unsettled:a", "unsettled", ["R-6"])]
    for c in chunks:
        if c["source_id"] == "unsettled":
            c["review_status"] = "draft"
    enabled = {"schema": 1,
               "internal-test": {"decision": {"decided_at": "2026-01-01", "ref": "t"},
                                 "risk_acceptance": {"unsettled": {"decided_at": "2026-01-01", "basis": "t"}},
                                 "items": ["unsettled:a"]},
               "stage-1": {"items": ["open:a", "para:a", "card:a", "inner:a"]},
               "stage-2": {"items": []}}
    return src, chunks, enabled


def selftest() -> int:
    src, chunks, enabled = _fx()
    results: list[tuple[str, bool]] = []

    def case(desc: str, ok: bool) -> None:
        results.append((desc, bool(ok)))

    s1 = make_context("stage-1", enabled, src, chunks, [])
    q = lambda *r: {"segment_id": "s", "target": {"rule_ids": list(r)}}  # noqa: E731

    b = build_bundle(q("R-1"), s1)
    case("원문 필드만 근거에 들어가고 AI 작성 필드는 들어가지 않는다",
         [set(e) for e in b["evidence"]] == [EVIDENCE_KEYS] and not (set(b["evidence"][0]) & AI_WRITTEN_FIELDS))
    case("근거의 text 는 원문 그대로", b["evidence"][0]["text"] == "원문 A")
    case("같은 청크에 규칙 ID 두 개가 맞아도 항목은 하나", len(build_bundle(q("R-1", "R-1-b"), s1)["evidence"]) == 1
         and build_bundle(q("R-1", "R-1-b"), s1)["evidence"][0]["match"]["rule_ids"] == ["R-1", "R-1-b"])
    case("paraphrase_only, internal_only 는 evidence 로", [e["display_policy"] for e in
         build_bundle(q("R-2", "R-4"), s1)["evidence"]] == ["paraphrase_only", "internal_only"])
    b = build_bundle(q("R-3"), s1)
    case("verbatim_only 는 원문 카드로만, evidence 에는 없다", not b["evidence"] and len(b["quote_cards"]) == 1)
    case("원문 카드만 있으면 근거 부족", b["insufficient"] and b["insufficient_reason"] == "no_rule_match")
    b = build_bundle(q("R-5"), s1)
    case("규칙 ID 가 맞아도 켜지지 않은 청크는 돌려주지 않는다", not b["evidence"] and b["diagnostics"]["rule_ids_not_enabled"] == ["R-5"])
    b = build_bundle(q("R-99"), s1)
    case("없는 규칙 ID 는 근거 부족 + 진단", b["insufficient"] and b["diagnostics"]["rule_ids_not_found"] == ["R-99"])
    case("규칙 ID 가 없으면 근거 부족", build_bundle(q(), s1)["insufficient"])
    case("stage-1 에서는 internal-test 에만 켠 청크가 안 보인다", build_bundle(q("R-6"), s1)["diagnostics"]["rule_ids_not_enabled"] == ["R-6"])
    it = make_context("internal-test", enabled, src, chunks, [])
    b = build_bundle(q("R-6"), it)
    case("internal-test 에서는 이용조건 미확정 청크도 evidence 로 (정책 값 없음)", len(b["evidence"]) == 1 and b["evidence"][0]["display_policy"] is None)
    case("internal-test 에서는 stage-1 에만 켠 청크가 안 보인다", build_bundle(q("R-1"), it)["diagnostics"]["rule_ids_not_enabled"] == ["R-1"])
    e2 = json.loads(json.dumps(enabled))
    e2["stage-2"]["items"] = []
    case("stage-2 는 stage-1 에 켠 청크를 포함한다", len(build_bundle(q("R-1"), make_context("stage-2", e2, src, chunks, []))["evidence"]) == 1)

    # 목록이 점검을 통과하지 못하면 만들지 않는다
    bad = json.loads(json.dumps(enabled))
    bad["stage-1"]["items"].append("open:off")
    bad_chunks = json.loads(json.dumps(chunks))
    for c in bad_chunks:
        if c["chunk_id"] == "open:off":
            c["review_status"] = "draft"  # draft 를 stage-1 에 켬
    try:
        make_context("stage-1", bad, src, bad_chunks, [])
        case("점검에 실패한 목록으로는 묶음을 만들지 않는다 (draft 청크를 stage-1 에 켠 경우)", False)
    except ValueError:
        case("점검에 실패한 목록으로는 묶음을 만들지 않는다 (draft 청크를 stage-1 에 켠 경우)", True)
    try:
        make_context("stage-9", enabled, src, chunks, [])
        case("알 수 없는 단계는 거부", False)
    except ValueError:
        case("알 수 없는 단계는 거부", True)

    # 점검 함수가 어긴 묶음을 잡는지
    good = build_bundle(q("R-1", "R-3"), s1)

    def tamper(fn) -> list[str]:
        t = json.loads(json.dumps(good))
        fn(t)
        return check_bundle(t, s1)

    case("[점검] AI 작성 필드가 evidence 에 섞이면 잡는다", bool(tamper(lambda t: t["evidence"][0].update(conditions=[{"self": ["ㄷ"]}]))))
    case("[점검] summary 가 섞이면 잡는다", bool(tamper(lambda t: t["evidence"][0].update(summary="AI 요약"))))
    case("[점검] match 에 condition_matched 가 섞이면 잡는다", bool(tamper(lambda t: t["evidence"][0]["match"].update(condition_matched=True))))
    case("[점검] 원문과 다른 text 를 잡는다", bool(tamper(lambda t: t["evidence"][0].update(text="바꾼 문장"))))
    case("[점검] verbatim_only 청크가 evidence 에 있으면 잡는다",
         bool(tamper(lambda t: t["evidence"].append(dict(t["quote_cards"][0])))))
    case("[점검] verbatim_only 가 아닌 청크가 카드에 있으면 잡는다",
         bool(tamper(lambda t: t["quote_cards"].append(dict(t["evidence"][0], chunk_id="para:a", display_policy="paraphrase_only")))))
    case("[점검] 켜지지 않은 청크가 있으면 잡는다",
         bool(tamper(lambda t: t["evidence"].append(dict(t["evidence"][0], chunk_id="open:off")))))
    case("[점검] 출처 정책 값이 다르면 잡는다", bool(tamper(lambda t: t["evidence"][0].update(display_policy="verbatim_only"))))
    case("[점검] 정상 묶음은 통과", check_bundle(good, s1) == [])

    # 실제 청크로: 모든 규칙 ID 에 대해 묶음을 만들어 규칙이 지켜지는지 (이 시험용 목록은 파일에 쓰지 않는다)
    try:
        real_src = json.loads(release_tools.SOURCES.read_text(encoding="utf-8"))
        real_chunks = [json.loads(l) for p in sorted(release_tools.CHUNK_DIR.glob("*.jsonl"))
                       if not p.name.endswith(".parents.jsonl") for l in p.read_text(encoding="utf-8").splitlines() if l.strip()]
        spr_all = [c for c in real_chunks if c["source_id"] == "nikl-spr"]
        spr = [c for c in spr_all if not release_tools.definition_only(c)]  # 제1~3항 같은 정의 청크는 켜지 않는다
        sim = {"schema": 1,
               "internal-test": {"decision": {"decided_at": "2026-01-01", "ref": "selftest"},
                                 "risk_acceptance": {"nikl-spr": {"decided_at": "2026-01-01", "basis": "selftest"}},
                                 "items": [c["chunk_id"] for c in spr]},
               "stage-1": {"items": []}, "stage-2": {"items": []}}
        rctx = make_context("internal-test", sim, real_src, real_chunks, [])
        defs = [c["chunk_id"] for c in spr_all if release_tools.definition_only(c)]
        with_defs = json.loads(json.dumps(sim))
        with_defs["internal-test"]["items"] += defs
        try:
            make_context("internal-test", with_defs, real_src, real_chunks, [])
            refused = False
        except ValueError:
            refused = True
        case(f"[실제 청크] 목록·정의 청크 {len(defs)}개({', '.join(defs)})를 켜면 근거를 만들지 않는다", refused and len(defs) > 0)
        rids = sorted({r for c in spr for r in c["rule_ids"]})
        ok = all(not check_bundle(build_bundle(q(r), rctx), rctx) and build_bundle(q(r), rctx)["evidence"] for r in rids)
        case(f"[실제 청크] 표준 발음법 규칙 ID {len(rids)}개 모두 규칙을 지키는 묶음이 만들어진다", ok and len(rids) > 0)
    except FileNotFoundError:
        pass

    for desc, ok in results:
        print(f"  {'✔' if ok else '✘'} {desc}")
    bad_n = sum(1 for _, ok in results if not ok)
    print(f"자체 시험 {len(results)}건, 어긋남 {bad_n}건")
    return 1 if bad_n else 0


def cmd_bundle(args: argparse.Namespace) -> int:
    enabled, src, chunks, entries = release_tools.load_real()
    try:
        ctx = make_context(args.stage, enabled, src, chunks, entries)
    except ValueError as e:
        print(f"✘ {e}")
        return 1
    print(json.dumps(build_bundle({"segment_id": args.segment, "target": {"rule_ids": args.rule}}, ctx), ensure_ascii=False, indent=2))
    return 0


def main() -> int:
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("selftest")
    b = sub.add_parser("bundle")
    b.add_argument("--stage", required=True, choices=list(STAGE_UNION))
    b.add_argument("--rule", action="append", default=[], help="규칙 ID (여러 번 지정 가능)")
    b.add_argument("--segment", default="manual")
    a = ap.parse_args()
    return selftest() if a.cmd == "selftest" else cmd_bundle(a)


if __name__ == "__main__":
    raise SystemExit(main())
