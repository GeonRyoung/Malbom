# 음절별 고정 연습 문구 (practice-cues.v1) — 내부 비공개 파일럿, 표준 발음법 제18·19항

작성: Grace · 2026-11-25 · 로컬 전용(푸시/PR/Slack 없음). 합성·팀 작성 예시만. **전문가 검수 전. 임상 주장 없음.**
이 문서는 overlay-practice-copy 의 MalBom-rag/docs 에 있으며 coach-evidence-contract.md 를 대체하지 않고 보완한다.

## 1. 무엇인가
치료사가 승인한 한 음절(문제 코드 + 승인 근거)에 대해, **그 낱말에 대해 팀이 확인해 둔 목표 발음**과 **고정된 연습 문구 3줄**을
내놓는 결정적 목록이다. 모델·검색 순위·규칙 추정이 없다. 같은 요청 + 같은 목록 버전 = 항상 같은 바이트.

| 파일 | 역할 |
|---|---|
| coach/src/malbom_coach_evidence/practice.py | 로더·검증·렌더러·교차 확인(derive_word)·작은 CLI |
| coach/src/malbom_coach_evidence/data/pilot/practice_cues.json | 버전 붙은 목록(pilot-1.0.0): 템플릿, 근거 결속 2개, 낱말 예시 19개(검증 13 + 보류 6) |
| tests/test_coach_practice.py, tests/fixtures/coach/practice_synthetic_examples.json | 시험 45개, 검토된 합성 사례 34개 |

기존 파일은 하나도 바꾸지 않는다(추가 전용). 기존 조회기·릴리스 점검·스냅샷·공개 목록(data/release/enabled.json)과 독립적이다.
pyproject 의 package-data(data/pilot/*.json)에 이미 포함된다.

## 2. 호출
    bundle  = load_internal_pilot(allow_internal_pilot=True)                 # 또는 스냅샷의 (store, manifest)
    catalog = load_practice_catalog(bundle, allow_internal_pilot=True)       # 호출 때마다 새로 만들어도 된다
    result  = catalog.cues(payload, store, manifest)                         # payload = retrieve_evidence 와 같은 서버 생성 요청
    result.public()                                                         # WAS 가 내보내는 값(사유 없음)

- 요청 형식은 retrieve_evidence 와 **같다**: utterance_id, target_text(NFC), assessment_source="validated_comparison",
  assessment="difference", approved_refs[{target_char_index,target_syllable,problem_code}], approved_evidence[{evidence_id,version}].
- 옵트인(allow_internal_pilot=True)이 없으면 PilotNotEnabled. 가져오기만으로는 아무것도 읽지 않는다.
- 요청 데이터로는 예외를 내지 않는다. 목록 자체가 어긋나면 로드 시 EvidenceDataError(닫힌 쪽).

## 3. 출력 (practice-cue.v1)
ok 일 때(참조별 cue, 승인된 참조 순):

    {"schema_version":"practice-cue.v1","catalog_version":"pilot-1.0.0","status":"ok","utterance_id":"syn-001","cues":[{
      "target_char_index":0,"target_syllable":"학","problem_code":"PILOT_NASALIZATION_18","example_id":"P18-001","word":"학문",
      "target_pronunciation":{"syllable":"항","word":"항문"},
      "lines":{"target":"목표 발음  ‘학문’ → [항문]","syllable":"표시된 음절  ‘학’ → [항]",
               "change":"소리 변화  받침 ㄱ → ㅇ  (뒤 음절 ‘문’의 첫소리 ㅁ 앞)",
               "practice":["연습 1  음절 따라 말하기: [항]","연습 2  낱말 따라 말하기: [항문]","연습 3  낱말 두 번 이어 말하기: [항문] [항문]"]},
      "citation":{"citation_id":"KN-PRON-18@v1#e1","evidence_id":"KN-PRON-18","version":"v1","excerpt_id":"e1","source_id":"KORNORMS-PRON-18",
                  "institution":"국립국어원 (한국어 어문 규범)","document":"표준어 규정 제2부 표준 발음법","clause":"제18항","authority":"…","url":"https://korean.go.kr/…",
                  "retrieved_at":"…","official_text_sha256":"…","excerpt":"(승인된 팀 작성 발췌)","expert_review":"not_reviewed",
                  "label":"팀 작성 설명 · 전문가 검수 전","scope":"internal_pilot_only"},
      "label":"팀 작성 설명 · 전문가 검수 전"}]}

보류(어떤 사유든 동일): {"schema_version":"practice-cue.v1","catalog_version":"pilot-1.0.0","status":"withheld","cues":[]}
→ WAS 는 기존 고정 카드만 보인다. 사유 코드(result.reason / result.withheld)는 서버 로그 전용이며 public() 에 없다.
참조가 여럿일 때 일부만 보류되면 나머지 cue 만 나가고(status ok) 보류된 참조는 조용히 빠진다.

## 4. 승인 범위·인용 요건 (모두 충족해야 cue)
1. 기존 근거 게이트 통과: 검증된 비교의 확정 차이, 서버가 만든 요청, (id, version)이 릴리스 목록에 있고 치료사 승인 집합에 정확히 일치, citable 이 엄격한 True, 승인된 문제 코드(+음절 제한).
2. 가져온 문서가 목록의 근거 결속(evidence_id, version, problem_code, source_id, excerpt_id)과 같고 발췌 SHA-256 이 고정값과 같다.
3. 로드 시 결속이 고정하는 것: 조항(제18항/제19항), 공식 원문 SHA-256, 권리 플래그(인용·색인 true, 재학습 false), 검수 상태 not_reviewed.
   → 출처나 근거가 "reviewed"로 바뀌거나 발췌가 바뀌면 **목록 로드가 실패**한다. 목록 버전을 올려 다시 결속해야 한다(조용히 "검수 완료"로 표시되지 않는다).
4. 범위: scope internal_pilot_only, public false, 조항은 정확히 {18, 19}. 해설·더 알아보기·연혁·북한 규정·공식 예시 목록은 쓰지 않는다. 공식 조항 문장을 그대로 싣지 않는다(발췌는 팀 문장).
5. 모든 cue 에 인용(citation)과 라벨이 붙는다. 인용 없는 cue 는 없다.

## 5. 낱말별 목표 발음과 보류
- cue 는 **목록에 있는 낱말**(띄어쓰기·문장부호로 끊은 한글 덩어리 전체가 낱말과 같을 때)에서 **변하는 음절**에만 나온다.
  제18항은 받침이 바뀌는 음절(학→항), 제19항은 첫소리가 바뀌는 음절(리→니, 앞 음절 '심'은 아님).
- 보류: 목록에 없는 낱말(학교), 조사가 붙은 형태(학문이), 띄어 쓴 두 낱말 사이(앞 날), 변하지 않는 음절(학문의 문, 심리의 심), 다른 조항 코드, 근거 불일치.
- **확인되지 않은 대응(mapping.status="unverified")** 은 발음 필드를 아예 갖지 않는다. 현재 6개: 앉는·닮는(인용 목록 밖 겹받침), 여덟마리(ㄼ은 낱말마다 다름),
  달님(제18·19항 환경 아님), 입력·독립(ㅂ·ㄱ 뒤 ㄹ = 붙임; 인용한 조항 첫 문장 범위 밖).
- 검증 항목(13개)은 로드 때마다 독립 교차 확인 코드(derive_word)로 다시 도출해 낱말 발음·음절 발음·변화 내용·유발 음절이 정확히 같아야 한다.
  교차 확인이 덮지 못하는 낱말은 verified 로 올릴 수 없고, 덮는 낱말을 unverified 로 내리는 것도 거부한다(조용한 누락 방지).
  derive_word 는 G2P 가 아니다: 18·19항 환경이 완전히 설명되는 낱말만 도출하고 나머지는 None.

## 6. 임상 주장 금지
템플릿과 렌더 결과 전체에 BANNED_CLAIM_TERMS(진단·치료·장애·효과·개선·정상·오류·원인·교정·"대신"·"발음했" 등)를 실행하고, 허용된 자리표시자(word, word_pron, syl, syl_pron, from, to,
trigger_syl, trigger_jamo)만 쓴다. cue 는 **목표**만 말한다. 아이가 실제로 어떻게 발음했는지, 원인, 연습의 효과는 말하지 않는다
(관찰되지 않은 원인 추정 금지). 목록 선언 uses 는 retraining/clinical_claims/generated_text/expert_review_claimed 모두 false 여야 로드된다.

## 7. 목록을 바꾸는 절차
1. practice_cues.json 에 낱말 추가(verified 는 교차 확인과 정확히 같아야 함. 못 덮으면 unverified + reason, 발음 쓰지 않음).
2. 합성 사례(practice_synthetic_examples.json)에 기대값을 **손으로** 추가하고 시험의 HAND 표에도 적는다.
3. catalog_version 과 changelog 를 올리고 'python -m malbom_coach_evidence.practice digest FILE --write' 로 digest 를 갱신한다.
4. 시험의 GOLDEN_SHA256 을 새 출력 값으로 갱신(의도한 변경만 통과).
5. ./run-tests.sh

CLI: python -m malbom_coach_evidence.practice check --allow-internal-pilot | digest FILE [--write] | run --allow-internal-pilot --cases FILE

## 8. 한계 (정직하게)
- 검증 항목은 **팀(Grace)이 작성·검토**했다. 교차 확인 코드도 같은 작성자의 것이라 독립 전문가 검증이 아니다. 한국어 음운론/언어재활 전문가의 검수가 필요하다. 라벨은 그대로 "전문가 검수 전".
- 인용 원문 해시·URL·조항은 overlay-grace 의 sources.json 값을 그대로 쓴다. 이번 작업에서 공식 페이지를 다시 대조하지 못했다(온라인 확인은 기존 선택 시험 MALBOM_ONLINE_SOURCE_CHECK=1).
- 문제 코드(PILOT_NASALIZATION_18, PILOT_LIQUID_NASALIZATION_19)는 Max 사전 확정 전 Grace 임시값이다. 확정되면 바인딩·시험·합성 사례를 함께 바꾼다.
- WAS/Leo/Web 에는 연결하지 않았다. 실제 흐름에서 검증된 음절 판정 producer 가 아직 없어(WORKER-HANDOFF.md) 지금은 실서비스 경로로는 열리지 않는다.
  연결 시 WAS 가 public() 을 그대로 렌더링하고, 모델이 cue 문구를 만들거나 고르지 않게 한다. overlay-abstention-gate 의 caregiver_intent 라벨과는 무관하며 evidence.json 을 바꾸지 않았다.
- 낱말 예시는 19개뿐이다. 공식 예시 단어 목록은 쓰지 않았다(사용 제외 대상). 새 낱말은 위 절차로만 추가한다.
