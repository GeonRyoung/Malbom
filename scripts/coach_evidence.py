"""보호자 코치용 승인 근거 조회 — 기존 출시 점검(release_tools / evidence)과 조회 패키지를 잇는 다리.

이 파일이 하는 일
  1. 근거를 내보내기 전에 기존 출시 점검을 그대로 통과시킨다.
       켜기·끄기 목록 → release_tools.validate → evidence.make_context (통과 못 하면 ValueError, 닫힌 쪽으로 실패)
     코치용 승인 근거 목록(조회 패키지의 ReleaseManifest)은 점검을 통과해 "켜진" 청크에 연결된 큐레이션
     레코드로만 만든다. data/release/enabled.json 은 읽기만 하고 고치지 않는다.
  2. 내부 비공개 파일럿(표준 발음법 제18·19항)은 명시적으로 요청할 때만 읽는다
       build_internal_pilot_release(allow_internal_pilot=True)
     파일럿 목록은 같은 점검의 internal-test 단계(단계 결정 + 출처별 위험 감수 기록)를 거친다. 공개 단계(stage-1,
     stage-2)에는 이용조건이 확정되지 않아(commercial_use=None) 켤 수 없다.
  3. 음소 단위 차이(malbom_adapter 출력)만으로는 근거를 찾지 않는다. 치료사가 검토한 확정 차이
     (assessment_source=validated_comparison, assessment=difference) + 서버가 확정한 음절 참조·문제 코드 +
     치료사가 승인한 (근거 ID, 버전)이 모두 있을 때만 요청이 만들어진다.

하지 않는 일: 인증·권한·공유 판단(WAS), 판정, 규칙 ID 추정, 예외 판단, 순위화 검색.

사용:
  python scripts/coach_evidence.py check     공개 출시 점검 + 파일럿 점검 결과 출력 (실패하면 종료 코드 1)
  python scripts/coach_evidence.py export --out coach-release.json [--stage stage-1 | --internal-pilot]
                                             점검을 통과한 목록만 WAS 용 스냅샷으로 쓴다 (실패하면 쓰지 않는다)
  python -m unittest discover -s tests -p "test_coach*.py"

패키지(malbom_coach_evidence)는 coach/ 에 있다. 설치되어 있지 않으면 저장소 안의 coach/src 를 쓴다(상대 경로).
"""
from __future__ import annotations

import argparse
import io
import json
import re
import sys
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parent
sys.path.insert(0, str(SCRIPTS))
try:
    import malbom_coach_evidence as pkg  # noqa: E402  (설치된 경우)
except ImportError:  # 저장소 체크아웃에서 바로 실행하는 경우
    sys.path.insert(0, str(ROOT / "coach" / "src"))
    import malbom_coach_evidence as pkg  # noqa: E402

import evidence  # noqa: E402
import release_tools  # noqa: E402

MODE_PUBLIC = "public"
MODE_INTERNAL_PILOT = "internal_pilot"
PUBLIC_STAGES = ("stage-1", "stage-2")
COACH_EVIDENCE_FILE = ROOT / "data" / "coach" / "evidence.json"  # 공개 단계용 큐레이션 레코드(아직 없음)
# 설명 LLM 입력과 사용자 노출에 쓸 수 있는 출처 정책(docs/metadata-schema.md 2.2). 팀이 쓴 문장은
# 원문 카드(verbatim_only)나 내부 전용(internal_only) 출처에 붙이지 않는다.
COACH_POLICIES = {"verbatim", "paraphrase_only"}
_UTT = re.compile(r"[A-Za-z0-9_-]{1,128}")
# 음소 단위 질의(malbom_adapter.convert_item 출력)의 표지. 이 키가 있으면 근거 요청이 아니다.
PHONE_LEVEL_KEYS = frozenset({"diff_type", "diff_subtypes", "segment_id", "observed", "malbom", "target"})


class NotApprovedAssessment(ValueError):
    """검토·승인된 확정 차이가 아니라서 근거를 요청할 수 없다. 사유 코드만 담는다."""


@dataclass(frozen=True)
class CoachRelease:
    mode: str
    stage: str
    store: object  # pkg.EvidenceStore
    manifest: object  # pkg.ReleaseManifest
    chunk_ids: frozenset  # 이 목록을 뒷받침하는, 점검을 통과해 켜진 청크 id
    views: Mapping = field(default_factory=dict)  # (evidence_id, version) -> 표시용 출처 정보
    records: tuple = ()  # 점검을 통과한 큐레이션 레코드(내보내기용)

    def load(self):
        """WAS 의 load_release() 훅이 기대하는 모양: (store, manifest)."""
        return self.store, self.manifest

    def citation_view(self, doc) -> dict:
        """검색된 Document 의 출처 표시 정보. 서버가 화면에 붙이며 모델은 만들지 않는다."""
        m = doc.metadata
        view = self.views[(m["evidence_id"], m["version"])]
        return {"citation_id": m["citation_id"], "text": doc.page_content, **view}


# ---------------------------------------------------------------- 점검을 거친 목록 만들기
def _kept_records(ctx, src: Mapping, records: list[dict]) -> list[dict]:
    kept = []
    for rec in records:
        cid = rec.get("chunk_id") if isinstance(rec, Mapping) else None
        if cid not in ctx.allowed:  # 켜지지 않은 청크에 붙은 레코드는 쓰지 않는다
            continue
        if src.get(ctx.by_id[cid]["source_id"], {}).get("display_policy") not in COACH_POLICIES:
            continue
        kept.append(rec)
    return kept


def _view(chunk: dict, source: dict, ctx) -> dict:
    # 원문 인용은 evidence.build_bundle 을 거친 것만 쓴다 (필드 규칙·출처 정책 규칙이 거기서 강제된다).
    bundle = evidence.build_bundle({"segment_id": "coach-view", "target": {"rule_ids": chunk.get("rule_ids", [])}}, ctx)
    quote = next((e["text"] for e in bundle["evidence"] if e["chunk_id"] == chunk["chunk_id"]), None)
    reviewed = chunk.get("review_status") == "reviewed" and release_tools.chunk_reviewers(chunk) >= 1
    return {
        "cite_label": chunk["cite_label"],
        "publisher": source.get("publisher"),
        "title": source.get("title"),
        "authority": source.get("version"),
        "url": source.get("origin_url"),
        "retrieved_at": source.get("license_checked_at"),
        "official_quote": quote,
        "label": "전문가 검수 완료" if reviewed else pkg.NOT_REVIEWED_LABEL,
        "expert_review": "reviewed" if reviewed else "not_reviewed",
    }


def _assemble(mode: str, stage: str, ctx, src: Mapping, records: list[dict]) -> CoachRelease:
    kept = _kept_records(ctx, src, records)
    store = pkg.EvidenceStore(kept)  # 레코드 형식 오류는 여기서 EvidenceDataError (닫힌 쪽으로 실패)
    manifest = pkg.ReleaseManifest(frozenset((r["evidence_id"], r["version"]) for r in kept))
    views = {}
    for r in kept:
        chunk = ctx.by_id[r["chunk_id"]]
        views[(r["evidence_id"], r["version"])] = _view(chunk, src[chunk["source_id"]], ctx)
    return CoachRelease(mode, stage, store, manifest, frozenset(r["chunk_id"] for r in kept), views,
                        tuple(json.loads(json.dumps(r)) for r in kept))


def build_public_release(enabled: dict, src: dict, chunks: list[dict], entries: list[dict],
                         records: list[dict], *, stage: str = "stage-1") -> CoachRelease:
    """공개 단계(stage-1/stage-2)의 코치 근거 목록. 점검 실패 시 ValueError."""
    if stage not in PUBLIC_STAGES:
        raise ValueError(f"공개 코치 목록은 {PUBLIC_STAGES} 만 쓴다 (internal-test 는 명시적 파일럿 로드로만)")
    ctx = evidence.make_context(stage, enabled, src, chunks, entries)
    return _assemble(MODE_PUBLIC, stage, ctx, src, records)


def load_public_release(*, stage: str = "stage-1", records_path: Path | None = None) -> CoachRelease:
    """저장소의 실제 data/release/enabled.json·data/sources.json·data/chunks 로 만든다 (호출마다 새로 읽는다)."""
    enabled, src, chunks, entries = release_tools.load_real()
    path = Path(records_path) if records_path else COACH_EVIDENCE_FILE
    records = json.loads(path.read_text(encoding="utf-8")).get("evidence", []) if path.exists() else []
    return build_public_release(enabled, src, chunks, entries, records, stage=stage)


def build_internal_pilot_release(*, allow_internal_pilot: bool = False, pilot_dir: str | None = None,
                                 real_src: Mapping | None = None, real_chunks: list[dict] | None = None) -> CoachRelease:
    """내부 비공개 파일럿. allow_internal_pilot=True 가 없으면 PilotNotEnabled.

    real_src / real_chunks 를 주면 저장소의 실제 출처·청크 id 와 겹치는지 본다(겹치면 ValueError).
    """
    if allow_internal_pilot is not True:
        raise pkg.PilotNotEnabled("internal pilot requires allow_internal_pilot=True")
    bundle = pkg.load_pilot(pilot_dir)
    derived = pkg.derive_gate_inputs(bundle)
    if set(derived["src"]) & set(real_src or {}):
        raise ValueError("파일럿 출처 id 가 실제 출처와 겹친다")
    if {c["chunk_id"] for c in derived["chunks"]} & {c["chunk_id"] for c in (real_chunks or [])}:
        raise ValueError("파일럿 청크 id 가 실제 청크와 겹친다")
    ctx = evidence.make_context(pkg.GATE_STAGE, derived["enabled"], derived["src"], derived["chunks"], [])
    listed = [r for r in bundle.records if (r["evidence_id"], r["version"]) in bundle.manifest.entries]
    return _assemble(MODE_INTERNAL_PILOT, pkg.GATE_STAGE, ctx, derived["src"], listed)


# ---------------------------------------------------------------- WAS 로 내보내기
def export_snapshot(release: CoachRelease) -> dict:
    """점검을 통과한 목록을 WAS 가 읽는 coach-release.v1 JSON 으로. WAS 는 점검 스크립트를 실행하지 않는다."""
    return pkg.build_snapshot(mode=release.mode, stage=release.stage, records=list(release.records),
                              chunk_ids=sorted(release.chunk_ids))


# ---------------------------------------------------------------- 요청 만들기 (음소 차이만으로는 만들지 않는다)
def utterance_id_from_adapter_query(query: Mapping) -> str:
    """malbom_adapter 질의의 segment_id('007-ev001')에서 발화 id('007')만 꺼낸다.

    sample_id 와 utterance_id 는 같은 문자열이다. 이 id 는 신원일 뿐이고 근거 요청의 자격이 아니다.
    """
    seg = query.get("segment_id") if isinstance(query, Mapping) else None
    uid = seg.rsplit("-ev", 1)[0] if isinstance(seg, str) and "-ev" in seg else None
    if uid is None or not _UTT.fullmatch(uid):
        raise ValueError("segment_id 가 malbom_adapter 형식이 아님")
    return uid


def build_request(report: Mapping, approved_refs: list[dict], approved_evidence: list[dict]) -> dict:
    """검토된 확정 차이 + 서버가 확정한 참조/승인으로 retrieve_evidence 의 요청을 만든다.

    report            Max 형식의 서버 발급 평가(utterance_id, target_text, assessment_source, assessment, differences)
    approved_refs     WAS 가 치료사 승인에서 확정한 [{target_char_index, target_syllable, problem_code}]
    approved_evidence WAS 가 치료사 승인에서 확정한 [{evidence_id, version}]
    NotApprovedAssessment 는 사유 코드만 담는다. 호출 측은 어떤 사유든 같은 고정 카드를 쓴다.
    """
    if not isinstance(report, Mapping):
        raise NotApprovedAssessment("report_not_mapping")
    if PHONE_LEVEL_KEYS & set(report):
        raise NotApprovedAssessment("phone_level_query_is_not_an_assessment")
    if report.get("assessment_source") != "validated_comparison":
        raise NotApprovedAssessment("assessment_source_not_validated")
    if report.get("assessment") != "difference":
        raise NotApprovedAssessment("assessment_not_difference")
    uid = report.get("utterance_id")
    rows = report.get("differences")
    if not isinstance(uid, str) or not _UTT.fullmatch(uid) or not isinstance(rows, list) or not rows:
        raise NotApprovedAssessment("malformed_report")
    if not isinstance(approved_refs, list) or not approved_refs:
        raise NotApprovedAssessment("no_approved_refs")
    for ref in approved_refs:
        if not isinstance(ref, Mapping) or set(ref) != {"target_char_index", "target_syllable", "problem_code"}:
            raise NotApprovedAssessment("malformed_ref")
        hit = [r for r in rows if isinstance(r, Mapping) and r.get("utterance_id") == uid
               and type(r.get("target_char_index")) is int
               and r["target_char_index"] == ref["target_char_index"]
               and r.get("target_syllable") == ref["target_syllable"]]
        if len(hit) != 1:
            raise NotApprovedAssessment("ref_not_in_validated_differences")
        if hit[0].get("requires_review") or hit[0].get("excluded_from_feedback"):
            raise NotApprovedAssessment("difference_pending_review")
    return {
        "utterance_id": uid, "target_text": report.get("target_text"),
        "assessment_source": "validated_comparison", "assessment": "difference",
        "approved_refs": [dict(r) for r in approved_refs],
        "approved_evidence": [dict(a) for a in approved_evidence],
    }


def retrieve_for_report(report, approved_refs, approved_evidence, release: CoachRelease, *, max_per_ref: int = 1):
    """build_request + retrieve_evidence. 자격이 없으면 저장소를 건드리지 않고 no_evidence 를 돌려준다."""
    try:
        payload = build_request(report, approved_refs, approved_evidence)
    except NotApprovedAssessment as e:
        return pkg.RetrievalResult(pkg.NO_EVIDENCE, str(e))
    store, manifest = release.load()
    return pkg.retrieve_evidence(payload, store, manifest, max_per_ref=max_per_ref)


# ---------------------------------------------------------------- 점검 명령
def cmd_check() -> int:
    bad = 0
    print("공개 출시 점검 (기존 release_tools, 읽기 전용)")
    try:
        results = release_tools.validate(*release_tools.load_real())
    except FileNotFoundError as e:
        enabled = json.loads(release_tools.ENABLED.read_text(encoding="utf-8"))
        print(f"  ! {Path(e.filename).name if e.filename else e} 없음 — enabled.json 만 빈 레지스트리와 대조")
        results = release_tools.validate(enabled, {}, [], [])
    for name, ok, detail in results:
        print(f"  {'✔' if ok else '✘'} {name} — {detail}")
        bad += not ok
    print("내부 파일럿 점검 (같은 점검의 internal-test 단계, 명시적 로드)")
    bundle = pkg.load_internal_pilot(allow_internal_pilot=True)
    d = pkg.derive_gate_inputs(bundle)
    for name, ok, detail in release_tools.validate(d["enabled"], d["src"], d["chunks"], []):
        print(f"  {'✔' if ok else '✘'} {name} — {detail}")
        bad += not ok
    rel = build_internal_pilot_release(allow_internal_pilot=True)
    print(f"  ✔ 파일럿 근거 {sorted(rel.manifest.entries)} (공개 아님, 전문가 검수 전)")
    public_items = {i for st in ("internal-test", "stage-1", "stage-2")
                    for i in json.loads(release_tools.ENABLED.read_text(encoding="utf-8")).get(st, {}).get("items", [])}
    leaked = set(d["enabled"][pkg.GATE_STAGE]["items"]) & public_items
    print(f"  {'✘' if leaked else '✔'} 공개 enabled.json 에 파일럿 항목 {'있음 ' + str(sorted(leaked)) if leaked else '없음'}")
    bad += bool(leaked)
    print(f"코치 근거 점검 실패 {bad}건")
    return 1 if bad else 0


def cmd_export(args) -> int:
    try:
        if args.internal_pilot:
            rel = build_internal_pilot_release(allow_internal_pilot=True)
        else:
            rel = load_public_release(stage=args.stage)
    except (ValueError, FileNotFoundError, pkg.EvidenceDataError) as e:
        print(f"✘ 내보내지 않는다: {e}")
        return 1
    snap = export_snapshot(rel)
    Path(args.out).write_text(json.dumps(snap, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"✔ {args.out}: mode={snap['mode']} stage={snap['stage']} 근거 {len(snap['manifest'])}건"
          + (" (비공개 파일럿 — 공개 배포 금지)" if snap["mode"] != "public" else ""))
    return 0


def main() -> int:
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("check")
    ex = sub.add_parser("export", help="점검을 통과한 목록을 coach-release.v1 JSON 으로 쓴다")
    ex.add_argument("--out", required=True)
    ex.add_argument("--stage", choices=PUBLIC_STAGES, default="stage-1")
    ex.add_argument("--internal-pilot", action="store_true", help="비공개 파일럿 목록(명시적 요청)")
    args = ap.parse_args()
    return cmd_check() if args.cmd == "check" else cmd_export(args)


if __name__ == "__main__":
    raise SystemExit(main())