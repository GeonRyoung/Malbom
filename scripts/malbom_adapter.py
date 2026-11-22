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
  - 입력이 서로 맞는지 점검한다. 맞지 않으면 질의를 만들지 않고 오류로 센다.

하지 않는 일 (입력에 없어서 비워 둔다)
  - target.spelling_phoneme, char_range, word, rule_ids (①의 발음 변환 추적이 필요함)
  - diff_subtypes, error_origin (③ 질의 구성 단계에서 계산)
  - 낱말 경계 처리: left/right는 발화 전체 음소열의 이웃이다. 낱말 경계의 '#'는 쓰지 않는다.
  - 발음 오류 판정. 차이는 인식 차이일 뿐이다.

사용:
  python scripts/malbom_adapter.py convert --input rag-input-examples.json [--output queries.jsonl]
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


class AdapterError(ValueError):
    pass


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
        queries.append({
            "segment_id": f"{sid}-ev{e:03d}",
            "target": {
                "phoneme": to_phoneme(target_phone, table, where),
                "left": neighbor(ref, left_i, table, where),
                "right": neighbor(ref, right_i, table, where),
            },
            "observed": {
                "phoneme": to_phoneme(d.get("predicted"), table, where),
                "confidence": d.get("confidence"),
            },
            "diff_type": op,
            "malbom": {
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
    assert q0["target"] == {"phoneme": "ㄱ@onset", "left": "ㅏ@nucleus", "right": "ㅣ@nucleus"}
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
    print("selftest 통과: 변환 3유형, 발화 가장자리, 거부 5건")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="cmd", required=True)
    conv = sub.add_parser("convert")
    conv.add_argument("--input", required=True)
    conv.add_argument("--output")
    sub.add_parser("selftest")
    args = parser.parse_args()
    return cmd_convert(args) if args.cmd == "convert" else selftest()


if __name__ == "__main__":
    sys.exit(main())
