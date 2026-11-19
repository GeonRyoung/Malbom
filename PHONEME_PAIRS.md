# 자유발화 음소 보고서 v2

POST `/api/v1/practice-sessions/{sessionId}/phoneme-reviews`에 기존 회원 인증,
CSRF 및 Idempotency-Key를 적용한다. GET Location으로 저장 결과를 재조회한다.
자유발화의 세션은 기록 묶음으로만 사용하며 콘텐츠 낱말이 목표 발화를 제한하지 않는다.
본문 예:

```json
{
  "speechMode": "free",
  "referenceSource": "confirmed_transcript",
  "transcript": "직접 말한 문장",
  "modelVersion": "actual-model-version",
  "practiceDurationMs": 3000,
  "observations": [{"token":"c0","startMs":100,"endMs":200,"confidence":0.9}]
}
```

provided는 기준 음소(referencePhones) 또는 기준 전사를 제공할 때,
confirmed_transcript는 사람이 확인한 전사, asr_hypothesis는 미확인 자동 전사,
none은 목표 없는 관측이다. none에서는 전사/기준 음소를 보내지 않는다.
목표 없음과 자동 전사 가설은 정확성 판정을 보류한다. speechMode=practice는
기존 세션 콘텐츠의 기준 읽기를 사용하며 자유 전사를 허용하지 않는다.

명시적 referenceContexts는 referencePhones와 같은 길이이며 각 항목은 slot,
leftBoundary/rightBoundary(same_syllable/syllable/word/pause/unknown),
onset(토큰/null/unknown), syllablePosition(initial/noninitial/unknown),
facts(verb_inflection, nasal_left_confirmed, lateralization_no_exception,
single_coda_grammatical_liaison), reliable을 가진다. 경계와 사실은 자동 추정하지 않는다.
left/right는 AI가 기준열에서 계산한다. facts는 입력 제공자가 확인한 사실이며
서버가 형태소 분석을 수행했다는 의미가 아니다.

최대 기준 512음소, 관측 512음소, 전사 2,000자, 5분이다. JSON 크기는 이 POST만
1MiB이고 다른 경로는 64KiB를 유지한다. 길이가 넘는 발화는 구간으로 나눠 경계
문맥을 함께 제공해야 하며 스트리밍 자동 분할은 구현하지 않았다.

응답 schemaVersion=2에는 pairKey, reasonCode, missingConditions,
phoneticContext와 referenceSource가 포함된다. v1은 과거 저장 보고서 읽기만
지원하며 새 분석은 v2로 수행한다. 관측 누락/변경, 부정확한 집계·근거 참조,
미확인 기준에 대한 확정 판정은 저장 전에 거절한다. 서비스 실패 시 시도 미저장.

실행: 기존 DB에 `alembic upgrade head`, `MALBOM_ANALYSIS_AI_URL=http://127.0.0.1:8101`,
세 서비스의 공통 토큰을 설정한다. AI/RAG 실행은 각 레포 PHONEME_PAIRS.md 참고.
`python -m pytest tests/test_phoneme_reviews.py tests/test_contract.py -q`로 실제 HTTP,
자유 전사/무기준/가설 입력, 저장·재조회·멱등성·인증을 확인한다.
