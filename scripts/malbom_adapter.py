#!/usr/bin/env python3
"""Malbom-ai 음소 인식 출력 → RAG 질의 객체(docs/metadata-schema.md 8.1) 변환기.

모델을 호출하지 않는다. 담당자가 정한 4필드 형식(정답 문장, 정답 음소열, 예측 음소열, 음소 차이)을
읽어 음소 구간 하나당 질의 객체 하나를 만든다. 입력 형식은 docs/integration-design.md 3.2.1.

  입력 항목: {sample_id, reference_text, reference_phones, predicted_phones, differences[]}
  차이 항목: {operation, reference, predicted, reference_index, predicted_index, event_index, ...}

하는 일
  - 음소 기호(k0, kf, ...)를 이 저장소 표기(ㄱ@onset, ㄱ@coda, ...)로 바꾼다.
    대응표는 data/rules/malbom-phone-map.json.
  - 정답 음소열에서 앞뒤 음소(left/right)를 찾는다. 삽입은 정렬 행 번호로 삽입 위치를 계산한다.
  - 차이 세부 유형(diff_subtypes)을 5.2·5.3 자질표로 계산한다(metadata-schema.md 6.2).
    여러 자질이 달라지면 모두 넣는다. 비음↔비비음이면 manner와 nasality를 함께 넣는다.
    같은 자모의 초성↔받침 혼동(ㄴ → ㄴ(받침) 등)은 자질이 같아 []이고, malbom.position_change로 표시한다.
    자음↔모음 대치도 []이고 malbom.class_change로 표시한다.
  - 입력이 서로 맞는지 점검한다. 맞지 않으면 질의를 만들지 않고 오류로 센다.

하지 않는 일 (입력에 없어서 비워 둔다)
  - target.spelling_phoneme, char_range, word (①의 발음 변환 추적이 필요함)
  - target.rule_ids: ①이 차이 항목에 rule_ids(문자열 목록)를 담아 보내면 그대로 넘기고, 없으면 []이다.
    규칙 ID를 음소 문맥에서 추측하지 않는다(경로 B는 평가 전이라 켜지 않는다. release-plan 4.3).
  - error_origin (표기형 음소가 있어야 판별할 수 있다. 6.3)
  - 낱말 경계 처리: left/right는 발화 전체 음소열의 이웃이다. 낱말 경계의 '#'는 쓰지 않는다.
  - 발음 오류 판정. 차이는 인식 차이일 뿐이다.

evidence.py 연결 (bundle)
  변환한 질의를 scripts/evidence.py 의 build_bundle 에 넣어 근거 묶음(8.3)을 만든다.
  규칙 ID 가 없으면 근거 부족으로 나온다(닫힌 쪽). excluded_from_feedback 이 참인 차이는 근거를 찾지 않고 건너뛴다.
  ①의 규칙 ID 가 아직 없으므로 시험할 때는 --rule 세그먼트=규칙ID 로 직접 넣을 수 있다.

사용:
  python scripts/malbom_adapter.py convert --input rag-input-examples.json [--output queries.jsonl]
  python scripts/malbom_adapter.py bundle --input rag-input-examples.json --stage internal-test [--rule 001-ev009=SPR-17]
  python scripts/malbom_adapter.py selftest
"""
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PHONE_MAP = ROOT / "data" / "rules" / "malbom-phone-map.json"
OPERATIONS = {"substitution", "deletion", "insertion"}
EDGE = "#"  # 발화의 처음·끝


# 자질표 (docs/metadata-schema.md 5.2, 5.3). 자음은 (place, manner, phonation), phonation이 없으면 None.
CONSONANTS = {
    "ㅂ": ("bilabial", "stop", "lax"), "ㅃ": ("bilabial", "stop", "tense"), "ㅍ": ("bilabial", "stop", "aspirated"),
    "ㅁ": ("bilabial", "nasal", None),
    "ㄷ": ("alveolar", "stop", "lax"), "ㄸ": ("alveolar", "stop", "tense"), "ㅌ": ("alveolar", "stop", "aspirated"),
    "ㅅ": ("alveolar", "fricative", "lax"), "ㅆ": ("alveolar", "fricative", "tense"),
    "ㄴ": ("alveolar", "nasal", None), "ㄹ": ("alveolar", "liquid", None),
    "ㅈ": ("palatal", "affricate", "lax"), "ㅉ": ("palatal", "affricate", "tense"), "ㅊ": ("palatal", "affricate", "aspirated"),
    "ㄱ": ("velar", "stop", "lax"), "ㄲ": ("velar", "stop", "tense"), "ㅋ": ("velar", "stop", "aspirated"),
    "ㅇ": ("velar", "nasal", None),
    "ㅎ": ("glottal", "fricative", None),
}
# 모음은 (glide, height, backness, rounded). 이중모음은 활음 + 단모음으로 분해한다(5.3).
_BASE = {"ㅣ": ("high", "front", False), "ㅟ": ("high", "front", True), "ㅡ": ("high", "back", False),
         "ㅜ": ("high", "back", True), "ㅔ": ("mid", "front", False), "ㅚ": ("mid", "front", True),
         "ㅓ": ("mid", "back", False), "ㅗ": ("mid", "back", True), "ㅐ": ("low", "front", False),
         "ㅏ": ("low", "back", False)}
_DIPHTHONG = {"ㅑ": ("j", "ㅏ"), "ㅒ": ("j", "ㅐ"), "ㅕ": ("j", "ㅓ"), "ㅖ": ("j", "ㅔ"), "ㅛ": ("j", "ㅗ"),
              "ㅠ": ("j", "ㅜ"), "ㅘ": ("w", "ㅏ"), "ㅙ": ("w", "ㅐ"), "ㅝ": ("w", "ㅓ"), "ㅞ": ("w", "ㅔ"),
              "ㅢ": ("ɰ", "ㅣ")}
VOWELS = {**{v: (None, *f) for v, f in _BASE.items()},
          **{v: (g, *_BASE[b]) for v, (g, b) in _DIPHTHONG.items()}}


class AdapterError(ValueError):
    pass


def split_phoneme(phoneme):
    jamo, position = phoneme.split("@")
    return jamo, position


def diff_subtypes(operation, target, observed):
    """차이 세부 유형(6.2). 반환: (유형 목록, 부가 표시 dict). 입력은 'ㄱ@onset' 표기."""
    if operation == "deletion":
        _, pos = split_phoneme(target)
        return (["coda_deletion"] if pos == "coda" else ["onset_deletion"] if pos == "onset" else []), {}
    if operation == "insertion":
        _, pos = split_phoneme(observed)
        return (["vowel_insertion"] if pos == "nucleus" else ["consonant_insertion"]), {}
    (tj, tp), (oj, op_) = split_phoneme(target), split_phoneme(observed)
    t_vowel, o_vowel = tp == "nucleus", op_ == "nucleus"
    if t_vowel != o_vowel:
        return [], {"class_change": True}
    if tj == oj:  # 같은 자모의 초성↔받침 혼동 등: 자질이 같다
        return [], {"position_change": True} if tp != op_ else {}
    subtypes = []
    if t_vowel:
        tg, th, tb, tr = VOWELS[tj]
        og, oh, ob, orr = VOWELS[oj]
        if th != oh:
            subtypes.append("vowel_height")
        if tb != ob:
            subtypes.append("vowel_backness")
        if tr != orr:
            subtypes.append("vowel_rounding")
        if tg != og:
            subtypes.append("glide")
    else:
        t_place, t_manner, t_phon = CONSONANTS[tj]
        o_place, o_manner, o_phon = CONSONANTS[oj]
        if t_place != o_place:
            subtypes.append("place")
        if t_manner != o_manner:
            subtypes.append("manner")
        if (t_manner == "nasal") != (o_manner == "nasal"):
            subtypes.append("nasality")
        if t_phon and o_phon and t_phon != o_phon:
            subtypes.append("phonation")
    return subtypes, {}


def load_phone_map(path=PHONE_MAP):
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    table = {p["symbol"]: p["phoneme"] for p in data["phones"] if p["phoneme"]}
    if len(table) != data["size"] - 1:
        raise AdapterError("음소 대응표의 항목 수가 맞지 않습니다.")
    return table


def to_phoneme(symbol, table, where):
    if symbol is None:
        return None
    if symbol not in table:
        raise AdapterError(f"{where}: 대응표에 없는 음소 기호 {symbol!r}")
    return table[symbol]


def neighbor(phones, index, table, where):
    if index < 0 or index >= len(phones):
        return EDGE
    return to_phoneme(phones[index], table, where)


def convert_item(item, table):
    """항목 하나(발화 하나)를 질의 객체 목록으로 바꾼다."""
    sid = str(item["sample_id"])  # '001'처럼 앞의 0을 지키려고 문자열로 둔다
    ref, pred = item["reference_phones"], item["predicted_phones"]
    diffs = sorted(item["differences"], key=lambda d: d["event_index"])
    queries = []
    insertions_before = deletions_before = 0
    for d in diffs:
        where = f"{sid} event {d['event_index']}"
        op = d["operation"]
        if op not in OPERATIONS:
            raise AdapterError(f"{where}: 알 수 없는 차이 유형 {op!r}")
        e, r_idx, p_idx = d["event_index"], d["reference_index"], d["predicted_index"]
        # 전체 정렬의 행 번호와 음소 배열 위치의 관계로 입력을 서로 점검한다.
        # 정렬 행 = (목표 쪽 음소 수 + 삽입 수) = (예측 쪽 음소 수 + 생략 수) 의 앞부분이다.
        expect_ref = e - insertions_before
        expect_pred = e - deletions_before
        if op == "insertion":
            if r_idx is not None or p_idx is None:
                raise AdapterError(f"{where}: 삽입은 reference_index=null, predicted_index가 있어야 합니다.")
            if p_idx != expect_pred:
                raise AdapterError(f"{where}: predicted_index {p_idx} 가 정렬 행 번호와 맞지 않습니다(기대 {expect_pred}).")
            if pred[p_idx] != d["predicted"]:
                raise AdapterError(f"{where}: 예측 음소열의 값이 차이 항목과 다릅니다.")
            left_i, right_i = expect_ref - 1, expect_ref  # 삽입 위치의 앞·뒤 목표 음소
            target_phone = None
            insertions_before += 1
        else:
            if r_idx is None:
                raise AdapterError(f"{where}: {op}에는 reference_index가 필요합니다.")
            if r_idx != expect_ref:
                raise AdapterError(f"{where}: reference_index {r_idx} 가 정렬 행 번호와 맞지 않습니다(기대 {expect_ref}).")
            if ref[r_idx] != d["reference"]:
                raise AdapterError(f"{where}: 정답 음소열의 값이 차이 항목과 다릅니다.")
            if op == "substitution":
                if p_idx is None or p_idx != expect_pred or pred[p_idx] != d["predicted"]:
                    raise AdapterError(f"{where}: 대치의 예측 쪽 인덱스 또는 값이 맞지 않습니다.")
            elif p_idx is not None or d["predicted"] is not None:
                raise AdapterError(f"{where}: 생략은 predicted_index와 predicted가 null이어야 합니다.")
            left_i, right_i = r_idx - 1, r_idx + 1
            target_phone = ref[r_idx]
            if op == "deletion":
                deletions_before += 1
        rule_ids = d.get("rule_ids", [])
        if not isinstance(rule_ids, list) or not all(isinstance(r, str) for r in rule_ids):
            raise AdapterError(f"{where}: rule_ids 는 문자열 목록이어야 합니다.")
        target_ph = to_phoneme(target_phone, table, where)
        observed_ph = to_phoneme(d.get("predicted"), table, where)
        subtypes, flags = diff_subtypes(op, target_ph, observed_ph)
        queries.append({
            "segment_id": f"{sid}-ev{e:03d}",
            "target": {
                "phoneme": target_ph,
                "left": neighbor(ref, left_i, table, where),
                "right": neighbor(ref, right_i, table, where),
                "rule_ids": list(rule_ids),
            },
            "observed": {
                "phoneme": observed_ph,
                "confidence": d.get("confidence"),
            },
            "diff_type": op,
            "diff_subtypes": subtypes,
            "malbom": {
                **flags,
                "reference_index": r_idx, "predicted_index": p_idx, "event_index": e,
                "start_sec": d.get("start_sec"), "end_sec": d.get("end_sec"),
                "playback": d.get("playback"),
                "requires_review": d.get("requires_review"),
                "review_reasons": d.get("review_reasons", []),
                "excluded_from_feedback": d.get("excluded_from_feedback", False),
                "reference_text": item["reference_text"],
            },
        })
    return queries


def convert(items, table):
    queries, errors = [], []
    for item in items:
        try:
            queries.extend(convert_item(item, table))
        except (AdapterError, KeyError, IndexError, TypeError) as err:
            errors.append(f"{item.get('sample_id', '?')}: {err!r}")
    return queries, errors


def bundles_for(queries, ctx):
    """질의마다 근거 묶음을 만든다. 근거 규칙(필드·출처 정책·켜기 목록)은 evidence.py 가 강제한다."""
    import evidence  # 질의 변환만 쓸 때는 필요 없으므로 늦게 가져온다
    out = []
    for q in queries:
        entry = {"segment_id": q["segment_id"], "diff_type": q["diff_type"]}
        if q["malbom"].get("excluded_from_feedback"):
            # 교정 근거에서 제외된 이벤트(README 5). 근거를 찾지 않는다.
            entry.update(skipped="excluded_from_feedback", bundle=None)
        else:
            entry.update(skipped=None, bundle=evidence.build_bundle(q, ctx))
        out.append(entry)
    return out


def cmd_bundle(args):
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import evidence
    import release_tools
    table = load_phone_map()
    items = json.loads(Path(args.input).read_text(encoding="utf-8"))
    queries, errors = convert(items, table)
    injected = dict(r.split("=", 1) for r in args.rule)
    unknown = sorted(set(injected) - {q["segment_id"] for q in queries})
    if unknown:
        print("오류: --rule 의 세그먼트가 없습니다:", unknown, file=sys.stderr)
        return 1
    for q in queries:
        if q["segment_id"] in injected:
            q["target"]["rule_ids"] = [*q["target"]["rule_ids"], injected[q["segment_id"]]]
    enabled, src, chunks, entries = release_tools.load_real()
    try:
        ctx = evidence.make_context(args.stage, enabled, src, chunks, entries)
    except ValueError as err:
        print(f"✘ {err}", file=sys.stderr)  # 켜기·끄기 목록이 점검을 통과하지 못하면 만들지 않는다
        return 1
    results = bundles_for(queries, ctx)
    text = json.dumps(results, ensure_ascii=False, indent=1)
    if args.output:
        Path(args.output).write_text(text + "\n", encoding="utf-8")
    else:
        sys.stdout.reconfigure(encoding="utf-8")
        print(text)
    made =[r for r in results if r["bundle"]]
    ok = sum(1 for r in made if not r["bundle"]["insufficient"])
    print(f"질의 {len(queries)}건 → 묶음 {len(made)}건 (근거 있음 {ok}, 근거 부족 {len(made) - ok}), "
          f"건너뜀 {len(results) - len(made)}, 변환 오류 {len(errors)}", file=sys.stderr)
    for err in errors:
        print("오류:", err, file=sys.stderr)
    return 1 if errors else 0


def cmd_convert(args):
    table = load_phone_map()
    items = json.loads(Path(args.input).read_text(encoding="utf-8"))
    queries, errors = convert(items, table)
    lines = "\n".join(json.dumps(q, ensure_ascii=False) for q in queries)
    if args.output:
        Path(args.output).write_text(lines + "\n", encoding="utf-8")
    else:
        sys.stdout.reconfigure(encoding="utf-8")
        print(lines)
    kinds = {k: sum(q["diff_type"] == k for q in queries) for k in sorted(OPERATIONS)}
    print(f"발화 {len(items)}건 → 질의 {len(queries)}건 {kinds}, 오류 {len(errors)}건", file=sys.stderr)
    for err in errors:
        print("오류:", err, file=sys.stderr)
    return 1 if errors else 0


def selftest():
    """손으로 만든 입력으로 변환과 점검 규칙을 시험한다. 실제 데이터는 쓰지 않는다."""
    table = load_phone_map()
    # 정답: aa k0 ii nf (ㅏ ㄱ ㅣ ㄴ(받침))  / 예측: aa kk xx ii nf nf
    # 정렬: 0 match, 1 대치(k0→kk), 2 삽입(xx), 3 match(ii), 4 match(nf), 5 삽입(nf)
    ok = {
        "sample_id": "007", "reference_text": "시험", "reference_phones": ["aa", "k0", "ii", "nf"],
        "predicted_phones": ["aa", "kk", "xx", "ii", "nf", "nf"],
        "differences": [
            {"operation": "substitution", "reference": "k0", "predicted": "kk", "reference_index": 1,
             "predicted_index": 1, "event_index": 1, "confidence": 0.9},
            {"operation": "insertion", "reference": None, "predicted": "xx", "reference_index": None,
             "predicted_index": 2, "event_index": 2, "confidence": 0.5},
            {"operation": "insertion", "reference": None, "predicted": "nf", "reference_index": None,
             "predicted_index": 5, "event_index": 5, "confidence": 0.4},
        ],
    }
    queries = convert_item(ok, table)
    assert [q["diff_type"] for q in queries] == ["substitution", "insertion", "insertion"]
    q0, q1, q2 = queries
    assert q0["target"] == {"phoneme": "ㄱ@onset", "left": "ㅏ@nucleus", "right": "ㅣ@nucleus", "rule_ids": []}
    assert q0["observed"]["phoneme"] == "ㄲ@onset" and q0["segment_id"] == "007-ev001"
    assert q1["target"]["phoneme"] is None and (q1["target"]["left"], q1["target"]["right"]) == ("ㄱ@onset", "ㅣ@nucleus")
    assert (q2["target"]["left"], q2["target"]["right"]) == ("ㄴ@coda", EDGE)  # 발화 끝의 삽입
    # 생략과 발화 처음의 대치
    de = {"sample_id": "008", "reference_text": "시험", "reference_phones": ["k0", "aa", "tf"],
          "predicted_phones": ["aa", "tf"],
          "differences": [{"operation": "deletion", "reference": "k0", "predicted": None, "reference_index": 0,
                           "predicted_index": None, "event_index": 0}]}
    d0 = convert_item(de, table)[0]
    assert d0["observed"]["phoneme"] is None and d0["target"]["left"] == EDGE and d0["target"]["right"] == "ㅏ@nucleus"
    assert q0["diff_subtypes"] == ["phonation"]            # ㄱ → ㄲ (평음 → 경음)
    assert q1["diff_subtypes"] == ["vowel_insertion"] and q2["diff_subtypes"] == ["consonant_insertion"]
    assert d0["diff_subtypes"] == ["onset_deletion"]
    # 차이 세부 유형(6.2 예시)
    cases = [
        ("ㅂ@onset", "ㅃ@onset", ["phonation"]), ("ㅌ@onset", "ㄷ@onset", ["phonation"]),
        ("ㄷ@onset", "ㄱ@onset", ["place"]), ("ㅅ@onset", "ㄷ@onset", ["manner"]), ("ㅈ@onset", "ㄷ@onset", ["place", "manner"]),
        ("ㅂ@onset", "ㅁ@onset", ["manner", "nasality"]), ("ㄴ@onset", "ㄷ@onset", ["manner", "nasality"]),
        ("ㅔ@nucleus", "ㅣ@nucleus", ["vowel_height"]), ("ㅡ@nucleus", "ㅣ@nucleus", ["vowel_backness"]),
        ("ㅗ@nucleus", "ㅓ@nucleus", ["vowel_rounding"]), ("ㅘ@nucleus", "ㅏ@nucleus", ["glide"]),
        ("ㅔ@nucleus", "ㅐ@nucleus", ["vowel_height"]),
    ]
    for target, observed, expected in cases:
        got, _ = diff_subtypes("substitution", target, observed)
        assert got == expected, (target, observed, got, expected)
    assert diff_subtypes("substitution", "ㄴ@onset", "ㄴ@coda") == ([], {"position_change": True})
    assert diff_subtypes("substitution", "ㄱ@onset", "ㅏ@nucleus") == ([], {"class_change": True})
    assert diff_subtypes("deletion", "ㄴ@coda", None) == (["coda_deletion"], {})
    # 모든 음소가 자질표에 있어야 한다 (대응표와 자질표의 불일치 방지)
    for phoneme in table.values():
        jamo, pos = split_phoneme(phoneme)
        assert jamo in (VOWELS if pos == "nucleus" else CONSONANTS), phoneme
    # 차이가 없으면 빈 목록
    assert convert_item({**ok, "differences": []}, table) == []
    # 틀린 입력은 거부해야 한다
    bad = [
        {**ok, "differences": [{**ok["differences"][0], "reference": "t0"}]},               # 음소열과 값이 다름
        {**ok, "differences": [{**ok["differences"][0], "reference_index": 2}]},            # 행 번호와 인덱스가 다름
        {**ok, "differences": [{**ok["differences"][0], "operation": "swap"}]},             # 모르는 유형
        {**ok, "differences": [{**ok["differences"][0], "predicted": "zz"}]},               # 대응표에 없는 기호
        {**de, "differences": [{**de["differences"][0], "predicted_index": 0, "predicted": "aa"}]},  # 생략인데 예측이 있음
    ]
    for case in bad:
        try:
            convert_item(case, table)
        except AdapterError:
            continue
        raise AssertionError(f"틀린 입력을 거부하지 못함: {case['differences'][0]}")
    # evidence.py 연결: 시험용 청크·출처(evidence._fx)로 묶음을 만든다. 실제 목록은 쓰지 않는다.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import evidence
    fsrc, fchunks, fenabled = evidence._fx()
    ctx = evidence.make_context("stage-1", fenabled, fsrc, fchunks, [])
    linked = json.loads(json.dumps(ok))
    linked["differences"][0]["rule_ids"] = ["R-1"]            # ①이 규칙 ID 를 넘긴 경우
    linked["differences"][2]["excluded_from_feedback"] = True  # 교정 근거에서 제외된 이벤트
    res = bundles_for(convert_item(linked, table), ctx)
    assert [r["skipped"] for r in res] == [None, None, "excluded_from_feedback"] and res[2]["bundle"] is None
    assert [e["chunk_id"] for e in res[0]["bundle"]["evidence"]] == ["open:a"] and not res[0]["bundle"]["insufficient"]
    assert res[1]["bundle"]["insufficient"] and res[1]["bundle"]["insufficient_reason"] == "no_rule_match"  # 규칙 ID 없음
    card = json.loads(json.dumps(ok)); card["differences"][0]["rule_ids"] = ["R-3"]   # verbatim_only 출처
    cb = bundles_for(convert_item(card, table), ctx)[0]["bundle"]
    assert not cb["evidence"] and len(cb["quote_cards"]) == 1 and cb["insufficient"]
    for bad_rules in ("R-1", [1]):
        broken = json.loads(json.dumps(ok)); broken["differences"][0]["rule_ids"] = bad_rules
        try:
            convert_item(broken, table)
        except AdapterError:
            continue
        raise AssertionError("rule_ids 가 목록이 아닌 입력을 거부하지 못함")
    print("selftest 통과: 변환 3유형, 발화 가장자리, 거부 5건, 세부 유형, evidence 연결")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="cmd", required=True)
    conv = sub.add_parser("convert")
    conv.add_argument("--input", required=True)
    conv.add_argument("--output")
    bund = sub.add_parser("bundle")
    bund.add_argument("--input", required=True)
    bund.add_argument("--stage", required=True, choices=["internal-test", "stage-1", "stage-2"])
    bund.add_argument("--rule", action="append", default=[], metavar="세그먼트=규칙ID",
                      help="①의 규칙 ID 가 없을 때 시험용으로 직접 넣는다 (여러 번 지정 가능)")
    bund.add_argument("--output")
    sub.add_parser("selftest")
    args = parser.parse_args()
    if args.cmd == "convert":
        return cmd_convert(args)
    return cmd_bundle(args) if args.cmd == "bundle" else selftest()


if __name__ == "__main__":
    sys.exit(main())
