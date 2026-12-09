# WAS API 계약

통합 초안 0.5.0에는 기존 API 36개와 기관·가족 API 66개가 있습니다.
호출 경로, 메서드, operationId는 [API 목록](api-catalog.json)에, 요청 스키마와 인증 헤더는
[OpenAPI](openapi.draft.json)에 있습니다. health의 contractVersion은 기존 클라이언트 계약 버전입니다.

## 기관 및 가족 연동

보호자의 일반 발음 질문은 로그인 후 `POST /api/v1/coach/public-reference/search`에 `question`만 보낸다. 발음 색인은 출처가 있는 한국어기초사전 표제어·활용형과 뜻별 발음을 조회한다. 발음 규칙은 출처가 연결된 표준 발음법 설명을 조회한다. 응답의 `hits[].citation`에서 근거를 확인할 수 있다.

일반 연습에서 음절 차이가 발견되면 연결된 기기는 완료된 분석 작업을 조회한다. 보호자가 선택 동의 `therapistAudioReview`를 허용했고 응답에 `reviewAudioAllowed: true`가 있을 때만 기기가 해당 시도의 `review-audio`로 원음을 보낸다. 본문은 `pcmBase64`이며 관측 음소와 같은 시간축의 14,400Hz 모노 16비트 little-endian PCM이다. 담당 치료사는 검토 목록의 `phoneCandidates[].audioUrl`에서 WAV 구간을 재생하고 `decision` 경로에 판단을 저장한다. 동의 철회 시 저장된 녹음을 삭제한다.

1. 운영자는 API 컨테이너에서 기관과 치료사 이메일을 등록합니다. `python -m scripts.provision_institution`은 코드를 대화형으로 받습니다.
2. 치료사는 기관에 가입해 이용자를 초대합니다. 초대·과제·설명·피드백·답장·보고서 생성에 같은 UUID v4 Idempotency-Key를 보내면 24시간 안에 같은 응답을 재사용합니다. 보호자는 메일을 받은 계정으로 로그인해 수락하고 필수 동의 3개를 저장합니다.
3. 별도 브라우저에서 기기 코드를 발급합니다. 보호자가 10분 안에 승인하면 발급한 기기가 전용 쿠키로 교환합니다.
4. 평가와 과제는 배정 ID를 연습 세션에 전달합니다. 평가의 기기 화면에는 응답 기록만 표시합니다. 과제 회차는 콘텐츠 전체를 한 번씩 끝낼 때마다 기록합니다. 배정 과제 하나의 일일 지정 회차를 모두 채우면 그날의 숙제 스티커 한 장을 지급합니다.
5. 분석은 로컬에서 얻은 46종 음소 ID 및 시간·신뢰도만 받습니다. 선택 필드 `channelObservations.lip`, `channelObservations.sound`에는 모델 버전과 채널별 음소 관측을 전달합니다. 독립 관측이 없는 채널은 null입니다. 음성·영상 원본은 요청 필드에 없습니다.
6. 치료사는 비교 결과와 공개 승인된 근거에 연결된 설명 문장을 검토한 후 보호자에게 피드백을 공개합니다. 공개 근거가 없거나 입력 품질이 부족하면 고정 안내문을 사용합니다. 내부 Ollama가 구성된 환경은 EXPLANATION_MODEL로 모델을 지정할 수 있습니다. 모델에는 검증된 표현 후보만 전송하고, 응답은 후보 목록과 문장별로 대조합니다.
7. 운영자는 API 컨테이너의 `python -m scripts.provision_gift --help`에서 기관별 선물 등록 인자를 확인할 수 있습니다. 보호자가 선물 예산과 스티커 목표를 정합니다. 아이는 예산 내 선물을 선택하고 보호자가 승인·거절합니다. 목표 달성 뒤 구매 기록과 앱 내 알림을 남깁니다. 운영 가격·결제·배송은 별도 계약 사항입니다.
8. 기관 관리자는 한국 날짜 기준 통계와 CSV 보고서를 조회합니다. 다운로드는 요청자만 15분 동안 사용할 수 있습니다. 파일에는 기본적으로 별칭과 다음 목표를 숨깁니다. 구독 변경과 데이터 삭제는 요청 접수 상태로 반환합니다.

서로 다른 쿠키를 쓰는 치료사·보호자·기기의 실제 HTTP 호출과 상태 검증은
[기관 API 검사](../scripts/check_institution_http.py)에서 확인할 수 있습니다.
CI는 일회용 PostgreSQL과 Mailpit을 사용하고 dev는 배포된 Nginx 및 AI·RAG 워커를 호출합니다.
회귀 검사에 쓰는 가상 기관과 계정은 종료 때 정리합니다.

## 연습 기기 재접속과 오늘의 활동

- 기기에서 앱을 열거나 세션 만료로 401을 받으면 `GET /api/v1/auth/csrf`로 CSRF 토큰을 받습니다. 이어서 `POST /api/v1/device-sessions/resume`에 Origin과 X-CSRF-Token을 보내고, 성공 응답의 새 csrfToken으로 이후 쓰기 요청을 합니다. 브라우저 요청에 `credentials: "include"`를 사용합니다. 404이면 기기 코드 발급 화면으로 돌아갑니다.
- 연습 기기는 접속을 재개할 때마다 365일 연장되는 HttpOnly 기기 쿠키를 사용합니다. 짧은 연습 세션이 만료돼도 기기 연결을 복구할 수 있습니다. 보호자가 기기를 해제·교체하거나 필수 동의를 철회하면 기존 연결은 즉시 효력을 잃습니다. 배포 전 연결은 유효한 세션이 남아 있을 때 재개 API를 호출하면 전환됩니다. 이미 만료된 예전 연결과 쿠키를 지운 기기는 새 코드를 한 번 입력합니다.
- 아이 기기에서 연습을 만들 때 숙제는 assignmentId와 `practiceMode: "assignment"`, 다시하기는 아이가 전에 완료한 contentId 및 해당 콘텐츠의 contentRevision과 `practiceMode: "retry"`, 자율 연습은 `practiceMode: "self"`를 전달합니다. 기존 클라이언트가 종류를 생략하면 배정 과제는 숙제, 일반 기기 연습은 자율 연습으로 처리합니다. 평가 세션에는 활동 종류를 보내지 않습니다.
- 다시하기와 자율 연습은 시도를 저장하고 세션 완료가 성공하면 반영됩니다. 숙제는 각 회차에서 모든 콘텐츠의 세션을 완료한 뒤 마지막 sessionId와 회차별 고유 occurrenceId로 `completeAssignment`를 호출합니다. 아직 지정 회차가 남았거나 같은 날 이미 숙제 스티커를 받았으면 `stickerDelta: 0`, `rewardEntryId: null`입니다. 같은 세션을 재전송하면 같은 완료 결과를 반환합니다.
- 아이와 보호자 모두 `GET /api/v1/learners/{id}/today`의 activities에서 종류별 completed를 읽고 completedCount와 totalCount로 진행도를 표시합니다. 연습을 끝낸 한국 날짜를 기준으로 세 활동에 각 한 장까지 지급합니다. 점수와 무관하며 같은 종류를 반복해도 추가로 지급하지 않습니다. 이전 버전에서 지급한 스티커와 누적 잔액은 보존합니다.

## 이번에 적용한 공통 규칙

연습 세션은 #10의 생성/목록/상세/완료/중단을 포함한다. 시도 저장/목록/단건은 #11에서 추가했다.
로컬 실제 시도 저장→완료를 검사하며 제품 web UI·dev 배포 검증은 별도다. 분석 위치·요약 제안값은 이 변경에서 확정하지 않는다.
쓰기의 잠금 순서는 멱등 키 → 사용자 → 콘텐츠(생성) 또는 세션(종료)이다.
시도 저장도 사용자 → 세션 순서를 유지해 종료와 동일하게 직렬화한다.
PostgreSQL에서는 transaction advisory lock으로 동일 멱등 키의 진행 중 요청에 409를 반환한다.
SQLite는 단일 writer 잠금으로 직렬화하므로 PostgreSQL 동시성 테스트를 대체하지 않는다.
성공 응답과 업무 변경은 한 트랜잭션에 저장하며, 성공 재생은 현재 ETag 비교보다 먼저 수행한다.

| 규칙 | 처리 |
| --- | --- |
| 실제 수신 본문 64KiB 초과 | 413, Content-Length가 없거나 작게 와도 검사 |
| 본문 없는 operation에 비어 있지 않은 본문 | 400 |
| 본문이 있는데 application/json이 아님 | 415 |
| UTF-8/JSON 구문 오류, NaN/Infinity | 400 |
| 중복 JSON 속성, 비유한 수(1e999), 짝 없는 Unicode surrogate | 400 |
| 스키마 타입·범위 위반, 알 수 없는 필드 | 422 |
| query 중복·알 수 없는 필드 | 422 |
| JSON 입력 필드명 | camelCase, snake_case 별칭 입력 거부 |
| JSON 정수 | 문자열·실수·bool 자동 변환 금지 |
| 페이지 query | ASCII 숫자만 허용, page 1~100000 / pageSize 1~100 |
| 리소스 ID | 소문자 UUID v4 문자열 |
| 공통 오류 | application/problem+json, 입력값·내부 예외 비노출 |

## 새 라우터 작성

`APIRouter(route_class=ContractRoute)`를 사용한다. 본문 스키마는 `RequestModel`을
상속하고, `parse_query(request, QueryModel)`로 query를 검증한다. 파라미터가 없는
public API에는 `Depends(no_query)`를 붙인다. 페이지 목록은 `pagination_query`를
기반으로 필터가 포함된 모델을 확장한다.

크기 → 본문/매체/구문 → 인증·CSRF → 파라미터/본문 스키마 순서를 유지한다.
인증·CSRF 구현 시 query dependency보다 먼저 실행되도록 배치하고 테스트한다.
`ContractRoute`가 아닌 라우터를 제품 코드에 추가하면 계약 범위 테스트가 실패한다.

문자열 정규화·HTML 금지·UTC 출력, 인증·CSRF·멱등성·ETag 등은 각 기능 구현에서
관련 스키마와 함께 추가한다. 현재 health 통과를 해당 규칙 전체의 구현으로 보지 않는다.

## 검사

`uv run pytest`가 OpenAPI 규격, API 목록 중복, 실제 라우터와 구현 목록의 일치,
health 응답 JSON Schema와 헤더, 공통 입력 경계값을 검사한다.
미구현 operation의 status를 implemented로 바꾸면 해당 라우트와 부분 계약도 함께
추가해야 한다. 실제 업무 동작 검사는 API별 테스트로 별도 작성한다.

## 다음 작업

1. 공통 원본 계약 확보·0.3.0 반영·승인 및 SHA 고정.
2. 공개 콘텐츠 조회의 PostgreSQL CI·dev 배포·프론트 연동 확인.
3. 계정 → 연습 순으로 확장. 분석 위치와 요약의 제안값은 조사/합의 후 반영.


## D1 구현 상태

공개 조회 3개, 모델·마이그레이션 `0002`, 반복 실행 가능한 개발 seed와 로컬 테스트를 추가했다.
표시 문자열은 원문 길이 검사 후 NFC/trim을 적용하며 제어문자·HTML을 거부한다.
목록과 개수는 단일 SQL 문으로 읽는다. PostgreSQL CI 및 dev 연동 결과는 별도 확인한다.
`pronunciationText` 의미와 공통 원본 계약 승인은 아직 보류이며, 개발 샘플은 null로 유지한다.


## 인증 구현 상태 (이슈 #8)

4개 인증 operation, User/AuthSession/RateBucket 모델과 마이그레이션 0003을 추가했다.
본문 크기·매체/구문 검사 뒤 세션 → CSRF/Origin → 역할 → query/body 검증 순서다.
일반 공개 조회에서도 유효한 로그인 세션의 성공 요청만 유휴 시간을 연장한다.
회원가입 전 계정은 테스트 fixture 전용이며 공개 계정 생성/우회 경로는 없다.

- 계약 원본 승인/SHA는 계속 #6에서 관리한다. 이 구현으로 승인 완료를 뜻하지 않는다.
- 정책 버전 미설정은 동의 필요로 처리하며 임의의 승인 버전을 만들지 않는다.
- 호출 제한은 공유 DB 원자적 UPSERT + RETURNING 기반 분 단위 고정 창이다.
- PostgreSQL 동시 세션 회전은 같은 이전 쿠키로 성공 1개만 허용하도록 행 잠금을 사용한다.
- 세션/비밀번호 원문과 SQL 파라미터·예외 메시지를 로그에 남기지 않는다.
- 브라우저/Vite 프록시 및 dev 통합 검증은 별도 확인한다.


## 가입 구현 상태 (이슈 #9)

getCurrentPolicies/registerUser/requestEmailVerification/confirmEmailVerification을 추가했다.
구현 operation은 총 12개이며 전체 33개 계약의 승인/SHA 고정은 여전히 #6에서 별도 처리한다.
User의 인증 세대, PolicyConsent, SignupAddress, ActionToken, MailJob과 마이그레이션 0004를 포함한다.

- 등록/재등록은 이메일 잠금 → 사용자 잠금 순서로 직렬화한다. 정책 동의·계정·세대·outbox는 같은 트랜잭션이다.
- 주소별 제한으로 생략하면 계정/세대/토큰/메일 작업을 바꾸지 않고 동일한 202를 반환한다.
- 워커는 현재 세대·lease를 확인하며 발급된 토큰 원문/수신자를 outbox에 저장하지 않는다.
- 인증 실패 횟수는 오류 응답 전에 커밋하고 5회 실패 토큰을 폐기한다. 성공 토큰은 한 번만 소비한다.
- 실제 약관/개인정보 문서, 대상 연령, 메일 공급자와 운영 차단 목록은 미확정이다. 기본 설정으로 가입은 비활성화된다.
- 테스트는 승인값을 모사한 fixture와 SMTP sink를 사용하며 실제 정책 승인이나 실제 수신자 배달을 뜻하지 않는다.

## 시도 저장 초안 (#11)

분석 요약 스키마는 문서 0.3.0의 제안값이며 합의 완료가 아니다. API 21/22/32를 추가했다.
PracticeAttemptCreateRequest/Output의 상태와 요약 null 조합을 JSON Schema에도 표현했다.
succeeded는 요약 필수, failed는 null이며 실패도 집계한다. 취소는 저장하지 않는다.
원본 미디어/점수는 허용하지 않는다. 실제 분석 실행 위치와 엔진은 이번 범위 밖이다.


## 비밀번호 복구 (#12 일부)

API 09/10 requestPasswordReset·confirmPasswordReset을 추가했다. 본문은 기존 EmailRequest와
PasswordResetRequest(token, newPassword)이며 응답은 각각 202와 Cookie 삭제를 포함한 204다.
15분 일회용 토큰은 password_reset 목적 및 reset_generation으로 검증한다.
재설정 성공은 모든 기기의 인증 세션과 다른 복구 토큰·미완료 작업을 원자적으로 무효화한다.
공통 IP 제한은 가입/인증과 합산한다. 로그인/재설정 모두 사용자 → 세션/토큰 잠금 순서다.
전체 공통 계약의 최종 승인/SHA 및 나머지 #12 API 완료를 뜻하지 않는다.


## 현재 비밀번호 확인 및 변경 (#12 일부)

API 13 changePassword를 추가했다. PasswordChangeRequest(currentPassword, newPassword)를 받고
성공 시 204 및 Cookie 삭제를 반환한다. 401 인증 필요, 403 CURRENT_PASSWORD_INVALID,
422 PASSWORD_NOT_ALLOWED, 429 RATE_LIMITED를 공통 오류 형식으로 제공한다.
사용자 잠금 안에서 세션 유효성과 현재 비밀번호를 확인하고 DB 기반 실패 횟수를 공유한다.
첫 실패부터 15분 내 5회 실패 후 추가 확인을 차단하며, 변경/복구 성공 시 카운터를 지운다.
공통 비밀번호 교체 로직은 모든 인증 세션과 이전 복구 토큰/작업도 같은 트랜잭션으로 폐기한다.
탈퇴는 아래 변경에서 추가했으며 정책 재동의는 남아 있다.


## 회원 탈퇴 (#12 일부)

API 14 deleteMyAccount, AccountDeletionRequest(currentPassword, confirmation=DELETE)를 추가했다.
로그인/CSRF와 비밀번호 변경에 공통인 실패 제한을 적용하며 성공은 Cookie 삭제를 포함한 204다.
주소→사용자 잠금과 하위 데이터부터의 명시적 삭제를 한 트랜잭션으로 처리한다.
본인 계정·학습 기록·요약·멱등성 기록·세션·동의·메일/토큰 데이터를 제거하고 공용 콘텐츠는 보존한다.
재호출은 폐기된 인증 상태이므로 401이며 탈퇴를 위한 멱등 키는 요구하지 않는다.
로그/백업 보관 정책과 제품 프런트 화면은 이 API 계약 범위 밖이다.


## 현재 정책 재동의 (#12)

`POST /api/v1/users/me/policy-consents` / `acceptCurrentPolicies`를 추가했다.
가입과 같은 ConsentInput을 사용하며 로그인 Cookie, Origin, X-CSRF-Token이 필요하다.
If-Match와 Idempotency-Key는 요구하지 않는다. 정확한 현재 버전과 명시적인 true 동의만 받는다.

- 현재 버전 불일치는 409 POLICY_VERSION_MISMATCH, 정책 설정 미비는 503이다.
- 사용자 행 잠금 후 세션을 재확인하고 동의 이력과 사용자 정책 버전을 한 트랜잭션에 저장한다.
- 최신 버전 반복 요청은 204 no-op으로 이력을 추가하지 않는다. 가입 활성화 및 SMTP 설정에 의존하지 않는다.
- 프로필 revision/updatedAt은 유지한다. policyConsentRequired가 true→false로 바뀌면 GET /users/me의 ETag가 바뀐다.
- 재동의 전에는 새 연습 시작만 차단하며 진행 중 연습의 저장/종료와 계정 보안 기능은 유지한다.
- 새 테이블/마이그레이션은 없다. 정책 문구·적용 대상·법률 검토의 확정을 의미하지 않는다.


## 프로필 수정·학습량 통계 (#13)

- updateMe: PATCH /users/me. 강한 If-Match 필수. displayName 및 세 필드를 모두 갖춘 preferences만 허용한다.
  생략한 필드는 유지하고 null/빈 객체/임의 속성은 422다. NFC/trim 후 값이 같으면 revision/updatedAt/ETag를 유지한다.
  오래된 ETag는 같은 값을 보내도 412다. 사용자 잠금 후 세션 및 정책 동의 여부가 포함된 프로필 ETag를 재확인한다.
- getPracticeStatistics: GET /users/me/practice-statistics?from=YYYY-MM-DD&to=YYYY-MM-DD.
  Asia/Seoul의 포함 날짜 1~366일. 세션 시작은 createdAt, 완료는 completed 상태의 finishedAt,
  시도·시간·고유 콘텐츠는 recordedAt 기준이다. 저장된 분석 실패·중단/만료 세션의 시도도 포함한다.
- 한 SQL 문에서 일별/기간 전체를 집계하므로 한 스냅샷을 사용한다. 기간 고유 콘텐츠 수를 일별 고유 수 합으로 계산하지 않는다.
  비활동 날짜는 0으로 채운다. timezone 데이터와 UTC 경계를 사용해 SQLite/PostgreSQL의 날짜 처리를 맞춘다.
- 기존 테이블을 사용한다. 원본 미디어·점수·정확도·향상률은 통계에 포함하지 않는다.


## 관리자 콘텐츠 (#14)

6개 admin operation을 추가해 목록의 33개 operation을 모두 구현했다. `openapi.draft.json`은 실제 구현의 로컬 계약 초안이며,
공통 원본 계약의 승인/SHA 확정 및 제품 프런트 통합 완료를 뜻하지 않는다.

- 권한은 content_admin만 허용. 관리자도 개인 연습 데이터는 자신의 기록만 조회한다.
- 생성은 draft/revision=1. 본문은 전체 필드 필수이며 PATCH는 생략 유지, pronunciationText만 null 허용, guideSteps 전체 교체다.
- 현재 강한 관리자 ETag를 비교한 뒤 수정/게시/보관한다. 동일 값·동일 상태는 no-op, stale ETag는 412.
- draft는 가이드 0개 허용, published는 1개 이상과 유효한 카테고리/텍스트/이미지 요건을 요구한다.
- CONTENT_IMAGE_HOSTS는 승인된 HTTPS 이미지 호스트의 쉼표 구분 목록. 기본값 빈 목록은 모든 이미지 URL을 거절한다.
  호스트는 정확히 일치해야 하며 credentials/비표준 포트/fragment/제어문자를 거절한다. URL을 서버에서 다운로드하지 않는다.
- 보관한 콘텐츠는 공개 조회/신규 시작에서 제외한다. 기존 세션 스냅샷과 시도 기록은 변경하지 않는다.
- 생성 멱등 키는 연습 API와 같은 (userId, key) 공간에서 24시간 보장한다. 사용자→콘텐츠 잠금 순서를 지킨다.
- 마이그레이션 0009: 기존 idempotency_results에 nullable content_id/FK 및 대상 하나만 존재하는 CHECK를 추가한다.
  기존 세션 결과를 보존한다. downgrade는 관리자 생성 캐시만 제거하고 세션 캐시는 보존한다.
