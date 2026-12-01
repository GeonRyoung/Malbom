# MalBom
<img width="1920" height="1080" alt="표지" src="https://github.com/user-attachments/assets/fa73e619-889c-4227-a96c-0d0545b21ac4" />
<div align="center">

  <h3> About MalBom</h3>

  <p>
    MalBom은 청각장애인이 소리에 의존하지 않고<br/>
    <b>텍스트·이미지 가이드와 시각 피드백</b>을 통해<br/>
    말하기를 연습하고 기록을 남길 수 있는 웹 서비스입니다.
  </p>

</div>

## PREVIEW

|                                      데스크탑 · 치료사                                      |                                   아이패드 · 아동                                    |                                          휴대폰 · 보호자                                           |
| :-----------------------------------------------------------------------------------------: | :----------------------------------------------------------------------------------: | :------------------------------------------------------------------------------------------------: |
| <img src="docs/screenshots/mockup-macbook-login.png" width="380" alt="치료사 로그인 화면"/> | <img src="docs/screenshots/mockup-ipad-entry.png" width="300" alt="아동 입장 화면"/> | <img src="docs/screenshots/mockup-iphone-feedback.png" width="130" alt="보호자 피드백 관리 화면"/> |

## 🌟오픈소스 활용 및 기여

MalBom의 한국어 입모양 가이드는 오픈소스 음성 합성 엔진 [chimera-vocal-synth](https://github.com/jamesondh/chimera-vocal-synth)(MIT, Copyright (c) 2026 Jameson Hodge)를 WebAssembly로 가져와 사용합니다. 연동 방법과 라이선스 고지는 [src/chimera/README.md](src/chimera/README.md)에 정리했습니다.

오픈소스를 사용하는 중 발견한 문제를 직접 고쳐 upstream에 기여했습니다.

- [#109 Korean: correct 밟- before consonants and ㅎ](https://github.com/jamesondh/chimera-vocal-synth/pull/109) (병합됨) — 한국어 발음 변환에서 `밟-`이 자음 앞에서 받침 /l/로 잘못 단순화되던 문제를 고쳤습니다. 예를 들어 `밟다`는 [밥따]로, `밟는`은 [밤는]으로, `밟히다`는 [발피다]로 소리 나도록 바로잡았고, 회귀 테스트를 함께 추가했습니다.

## TEAM

|                               developer                                                                                                                    |       developer                                                                                                                                   |
| :-----------------------------------------------------------------------------------------------------------------------------------------------: | :--------------------------------------------------------------------------------------------------------------------------------------: |
| <a href="https://github.com/GeonRyoung"><img src="https://avatars.githubusercontent.com/GeonRyoung" width="90" height="90" alt="GeonRyoung"/></a> | <a href="https://github.com/Pdar124"><img src="https://avatars.githubusercontent.com/Pdar124" width="90" height="90" alt="Pdar124"/></a> |
|                                                    [GeonRyoung](https://github.com/GeonRyoung)                                                    |                                                  [Pdar124](https://github.com/Pdar124)                                                   |

---
## 목차

- [프로젝트 소개](#프로젝트-소개)
- [기술 스택](#기술-스택)
- [실행 방법](#실행-방법)
- [프로젝트 구조](#프로젝트-구조)
- [CI/CD](#cicd)
- [Branch Convention](#branch-convention)
- [Commit Convention](#commit-convention)


## 프로젝트 소개

청각장애인이 소리에 의존하지 않고 말하기를 연습하고 기록을 남기는 서비스 MalBom의 API 서버입니다.

현재 문서 기준 33개 API를 구현했습니다. 제품 프런트 연동, 승인된 공통 계약과 공개 운영 준비는 별도입니다.

API 목록과 구현 범위, 공통 요청 검증 규칙은 [contracts/README.md](contracts/README.md)를
참고합니다. `openapi.draft.json`은 구현된 API·공통 오류를 담은 승인 전 부분 계약입니다.
현재 health는 query와 본문을 받지 않으며 잘못된 입력은 공통 문제 응답으로 거부합니다.

중복 JSON 속성, 짝 없는 Unicode surrogate 및 비유한 수는 업무 처리 전 400으로 거부합니다.
Nginx 자체 본문 제한도 공통 413 형식을 사용합니다. upstream 장애 시 JSON에 안전하지 않은
비정상 경로의 `instance`는 `/api/`로 표시하고 정상 API 경로는 그대로 보존합니다.

비밀번호 차단 목록은 프로세스당 한 파일 버전을 캐시하며 요청마다 파일 상태를 확인합니다.
파일 교체·수정 시 다시 읽고, 삭제·손상·읽기 중 변경 시 가입/비밀번호 변경을 503으로 막습니다.
사용자가 입력한 비밀번호는 캐시하지 않습니다. 목록 갱신은 같은 디렉터리의 새 파일을 원자적으로
교체하는 방식을 권장합니다. 공개 콘텐츠 목록 SQL은 응답 필드만 조회해 큰 가이드 JSON 로딩을 줄입니다.

호출 제한의 만료 카운터 정리는 한 요청당 최대 500개를 처리하며 PostgreSQL에서 다른 요청이
갱신 중인 행은 건너뜁니다. 현재 요청의 제한 카운터 증가·429 판단은 기존과 동일하게 유지합니다.
분 경계에서 이전 요청이 늦게 도착해도 더 최신 카운터를 과거 시각으로 되돌리거나 초기화하지 않습니다.

health는 배포 이미지에 고정된 마이그레이션 파일의 head 목록만 프로세스 내 캐시합니다.
DB 연결 및 실제 적용 revision은 매번 확인하므로 DB 장애나 downgrade를 성공으로 캐시하지 않습니다.
마이그레이션 소스 변경은 새 이미지 배포/프로세스 재시작을 통해 반영합니다.

## Postman 전체 회귀 테스트

DB 백업 및 격리 복원 명령과 운영 시 남은 결정은 [백업·복원 절차](deploy/BACKUP.md)를 참고합니다.

[Postman 컬렉션](tests/postman/MalBom.local.postman_collection.json)은 현재 구현된 33개 API의
성공 경로와 인증·CSRF·입력 오류·타인 자료·멱등 재전송·ETag 충돌을 111개 요청으로 검사합니다.
가입과 인증은 실제 SMTP를 통해 로컬 Mailpit으로 전달합니다. 운영 서버나 외부 이메일로 발송하지 않습니다.

Docker와 Node.js가 설치된 환경에서 저장소 루트에서 실행합니다.

```bash
docker compose -f tests/integration/compose.yml up --build --detach
uv run python scripts/run_postman.py --label local
# 검사 후 이번 테스트의 컨테이너와 임시 DB만 정리
docker compose -f tests/integration/compose.yml down --volumes
```

실행기는 Newman 6.2.1을 사용하고 실행마다 별도 회원과 타인 소유권 검증용 빈 세션 fixture를 준비합니다.
API는 `127.0.0.1:18081`, 메일함은 `127.0.0.1:18026`에만 열립니다.
DB는 이 Compose 환경 전용이며 컨테이너 종료 후 보존하지 않습니다. 운영 배포 설정·계정은 변경하지 않습니다.
연속 실행에도 실제 호출 제한이 적용됩니다. 독립 실행 결과가 필요하면 테스트 스택을 정리한 뒤 다시 띄웁니다.

결과는 `.artifacts/postman/local.summary.json`에, 상세 실행 기록과 임시 환경은 같은 폴더에 저장합니다.
상세 기록에는 테스트 전용 비밀번호·쿠키·토큰이 들어갈 수 있으므로 해당 폴더는 Git에서 제외했습니다.
컬렉션에는 고정 자격 증명을 넣지 않으며, 모든 구현 operation의 성공 응답이 없으면 실행기가 실패합니다.

PR CI의 `실제 HTTP API 회귀` 작업도 같은 전용 Compose와 실행기를 사용합니다.
기존 Deploy의 재사용 CI에 포함되어 실패하면 이미지 게시와 서버 배포가 진행되지 않습니다.
실패를 허용하거나 검사 대상을 skip하지 않습니다. 테스트 환경은 성공·실패 모두 정리합니다.
GitHub artifact에는 비밀값 없는 `ci.summary.json`만 14일간 보관하며 원문 보고서/환경 파일은 올리지 않습니다.
요약에는 WAS 커밋, 추적 파일 수정 여부, 계약 초안·컬렉션 SHA-256을 기록합니다.
web을 실행하지 않으므로 `webSha=null`, 승인된 공통 계약이 아니므로 `contractSha=null`입니다.
이 작업은 WAS HTTP 회귀 게이트이며 제품 web·was 전체 통합 게이트 완료를 뜻하지 않습니다.

Postman 데스크톱에서 컬렉션과 생성된 `local.postman_environment.json`을 import하여 실행할 수도 있습니다.
현재 확인한 비로그인 Lightweight 모드는 컬렉션 실행이 제한되어 있으므로 로그인 없이 일괄 검사할 때는
위 실행기를 사용합니다. [Postman의 컬렉션 실행 흐름 문서](https://learning.postman.com/v11/docs/tests-and-scripts/running-collections/building-workflows/)
와 같은 컬렉션 스크립트를 사용합니다.

검증 범위:

- 이전 리팩토링(4058118) 전후 각각 17/17 API, 41개 요청, 167개 assertion 성공. 생성 OpenAPI도 전후 동일.
- PostgreSQL 기존 회귀 207개와 컬렉션 누락 검사 1개 통과. SQLite 201개 통과·PostgreSQL 전용 7개 제외.
- 현재 컬렉션은 실제 시도 저장 API로 성공/실패 시도를 만든 뒤 합계·완료·이력을 확인합니다.
  분석 요약 값은 합성 fixture이며 실제 분석 엔진 검증은 아닙니다.
- dev 익명 점검에서는 health·CSRF·콘텐츠 목록 응답을 확인했습니다. 콘텐츠는 비어 있고 정책 조회는 503입니다.
  인증 API의 익명 요청 거절 확인과, 승인 정책·가입 활성화 후 성공 흐름 검증은 구분합니다.
- 제품 프런트 UI, 계약 SHA 고정, 배포 게이트와 운영 정책·SMTP 활성화는 별도 미완료 항목입니다.

공통 응답/이메일 검증은 `app/core/schemas.py`, 필수 헤더는 `app/core/preconditions.py`,
목록과 개수를 같은 SQL로 읽는 처리는 `app/db/pagination.py`에서 관리합니다.

## 연습 세션 API 확인 (이슈 #10)

마이그레이션 `0005` 적용 후, 현재 정책에 동의한 인증 회원과 published 콘텐츠가 필요합니다.
가입 활성화에 필요한 승인 설정은 기존 #9에서 별도로 관리합니다. API 검증을 위해 운영 가입 제한을 해제하지 않습니다.

| API | 기능 |
| --- | --- |
| `POST /api/v1/practice-sessions` | 콘텐츠 ID·revision으로 연습 시작 |
| `GET /api/v1/practice-sessions` | 내 이력·진행 중 복구 |
| `GET /api/v1/practice-sessions/{sessionId}` | 콘텐츠 사본·상태·ETag 조회 |
| `POST /api/v1/practice-sessions/{sessionId}/complete` | 저장된 시도가 있는 세션 완료 |
| `POST /api/v1/practice-sessions/{sessionId}/abandon` | 연습 중단, 기록 보존 |

프런트 Vite 프록시 또는 동일 origin `/api` 환경에서 로그인한 뒤 아래 예제를 실행합니다.
Origin은 브라우저가 자동으로 보냅니다. POST 주소를 브라우저 주소창에서 여는 것은 검증 방법이 아닙니다.

```javascript
const csrf = await fetch('/api/v1/auth/csrf').then(r => r.json());
const list = await fetch('/api/v1/contents').then(r => r.json());
const content = list.items[0]; // published 콘텐츠가 있는 개발 환경
const key = crypto.randomUUID(); // 같은 작업의 네트워크 재시도에는 재사용
const started = await fetch('/api/v1/practice-sessions', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-CSRF-Token': csrf.csrfToken,
    'Idempotency-Key': key,
  },
  body: JSON.stringify({contentId: content.id, contentRevision: content.revision}),
});
if (started.status !== 201) throw await started.json();
const session = await started.json();
const path = `/api/v1/practice-sessions/${session.id}`;
const detail = await fetch(path);
const ended = await fetch(`${path}/abandon`, {
  method: 'POST', // 본문 없음
  headers: {
    'X-CSRF-Token': csrf.csrfToken,
    'Idempotency-Key': crypto.randomUUID(),
    'If-Match': detail.headers.get('ETag'),
  },
});
console.log(ended.status, await ended.json());
console.log(await fetch('/api/v1/practice-sessions?status=abandoned').then(r => r.json()));
```

- 활성 세션 충돌: `409 ACTIVE_SESSION_EXISTS`, 본인 기존 ID가 `resourceId`에 포함됩니다.
- 상세/이력은 원본 콘텐츠 수정·보관 후에도 시작 당시 사본을 반환합니다.
- 생성 시각부터 24시간 만료이며, GET은 세션 저장 상태·revision을 변경하지 않습니다.
- 완료/중단은 최신 강한 ETag가 필요합니다. 누락 428, 형식 오류 400, 오래된 값 412입니다.
- 동일 멱등 키·본문·If-Match는 최초 성공 응답을 24시간 재생합니다. 다른 요청에 키를 재사용하면 409입니다.
- 시도 저장 전 완료는 `409 NO_ATTEMPTS`입니다. 아래 API로 시도를 저장하고 세션을 다시 조회해
  최신 ETag로 완료합니다. 저장/완료 경합은 PostgreSQL에서 직렬화합니다.
- 쓰기는 사용자당 60회/분으로 제한합니다. 동시성 검증은 PostgreSQL 테스트로 수행합니다.

로컬 브라우저 재현은 기존 가입 테스트 환경에 개발 콘텐츠 seed를 넣은 후
`uv run --with playwright python scripts/check_browser_signup.py --practice`를 실행합니다.
가입·인증·로그인 다음 세션 생성→멱등 재전송→새로고침 복구→빈 세션 완료 거절→중단→이력을 검사합니다.
이 스크립트는 localhost 전용이며 제품 프런트 UI 검증을 대신하지 않습니다.

## 기술 스택

| 구분 | 사용 기술 |
| --- | --- |
| 언어 | Python 3.12 |
| 프레임워크 | FastAPI, Uvicorn |
| DB | PostgreSQL 17, SQLAlchemy, Alembic |
| 패키지 관리 | uv |
| 린트, 테스트 | Ruff, pytest |
| 인프라 | Docker Compose, Nginx, 네이버클라우드 서버 1대 |
| CI/CD | GitHub Actions, GitHub Container Registry |

## 실행 방법

### 요구 사항

- [uv](https://docs.astral.sh/uv/)
- Docker (로컬 PostgreSQL 실행용)

### 설치 및 실행

```bash
# 의존성 설치
uv sync

# 환경 변수 파일 생성 후 값 수정
cp .env.example .env

# PostgreSQL 실행 (.env의 DATABASE_URL과 값을 맞춘다)
docker run --detach --name malbom-db \
  --env POSTGRES_USER=malbom \
  --env POSTGRES_PASSWORD=change-me \
  --env POSTGRES_DB=malbom \
  --publish 127.0.0.1:5432:5432 \
  postgres:17

# 마이그레이션 적용
uv run alembic upgrade head

# 개발 서버 실행
uv run uvicorn app.main:app --reload
```

`http://localhost:8000/api/v1/health`에서 동작을 확인할 수 있습니다.

### 공개 콘텐츠 조회와 개발 샘플

마이그레이션 후 개발 DB에만 샘플을 넣습니다. 자동 배포에서는 seed를 실행하지 않습니다.

```bash
uv run python -m app.db.seed --development
```

카테고리 2개와 공개 콘텐츠 2개를 추가하며, 재실행해도 기존 행을 수정하거나 삭제하지 않습니다.

dev·운영 서버 배포는 각각 처음 한 번만 선물 후보 `블록 세트`(블록·퍼즐, 15000원, 기관 없음)를 추가합니다.
`--block-gift`로 수동 실행할 수도 있으며, 보호자가 정한 예산(`maxAmount`)이 15000원 이상이어야
`gift-options`에 나옵니다. 예산을 넘는 선물은 dev에서도 제외됩니다.

- `GET /api/v1/content-categories`: 카테고리 정렬 목록
- `GET /api/v1/contents?kind=word&page=1&pageSize=20`: 공개 목록
- `GET /api/v1/contents/33333333-3333-4333-8333-333333333333`: 샘플 상세/가이드

목록은 `categoryId`, `kind`, `difficulty`, `q`를 AND로 결합합니다. 검색 대상은 제목 또는
연습 텍스트이며 `%`, `_`도 일반 문자로 검색합니다. 비공개·미존재 상세는 동일한 404입니다.
`pronunciationText` 의미는 합의 전이며 샘플은 `null`입니다. 자동 발음 변환을 수행하지 않습니다.

### 세션 인증 흐름

1. `GET /api/v1/auth/csrf`로 익명 HttpOnly 쿠키와 `csrfToken`을 받습니다.
2. `POST /api/v1/auth/login`에 이메일·비밀번호 JSON, 쿠키, `Origin`, `X-CSRF-Token`을 보냅니다.
3. 로그인 성공 후 교체된 쿠키와 응답의 새 `csrfToken`을 사용합니다.
4. `GET /api/v1/users/me`로 프로필과 ETag를 조회합니다.
5. `POST /api/v1/auth/logout`에 현재 쿠키·Origin·CSRF를 보내면 현재 기기 세션만 폐기합니다.

회원가입·메일 인증은 아래 설정을 갖춘 경우에만 활성화됩니다.
배포 seed에는 계정이나 공개 로그인 우회 기능을 넣지 않습니다.

로컬 서버에서 익명 흐름만 확인하려면 PowerShell에서 실행합니다.

```powershell
$authSession = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$csrf = Invoke-RestMethod http://localhost:8000/api/v1/auth/csrf -WebSession $authSession
Invoke-WebRequest http://localhost:8000/api/v1/auth/logout -Method Post -WebSession $authSession `
  -Headers @{Origin='http://localhost:5173'; 'X-CSRF-Token'=$csrf.csrfToken}
```

`ALLOWED_ORIGINS`는 경로 없는 정확한 Origin 목록이며, 프론트 개발 서버의 Origin과 맞춥니다.
HTTP 로컬 프록시 개발은 `COOKIE_SECURE=false`, HTTPS 운영은 `true`를 사용합니다.
익명 세션은 고정 30분, 로그인 세션은 유휴 30분/절대 24시간입니다. 성공한 요청만
유휴 시간을 연장하며 health·CSRF 조회는 제외합니다. 실패한 요청은 연장하지 않습니다.
세션 원문은 쿠키로만 전달하고 DB에는 SHA-256 해시를 저장합니다.

약관/개인정보 처리방침의 승인 버전을 `CURRENT_TERMS_VERSION`, `CURRENT_PRIVACY_VERSION`에
설정하면 사용자 동의 버전과 비교합니다. 미설정 시 `policyConsentRequired=true`입니다.
실제 정책 조회·재동의·가입 처리는 후속 이슈에서 구현합니다.

호출 제한은 DB 공유 카운터로 분 단위 고정 창을 사용합니다. 로그인 IP 10회/이메일 5회,
CSRF IP 60회, 로그아웃 IP 60회, 인증 GET 사용자 120회이며 초과 시 429와 Retry-After를 반환합니다.
공개 GET 전체 제한과 나머지 쓰기 작업 제한은 해당 통합/기능 단계에서 추가합니다.
IP는 ASGI peer 기준이며 배포 Nginx가 전달 IP를 덮어쓰는 기존 구성을 전제로 합니다.

비밀번호는 [argon2-cffi](https://argon2-cffi.readthedocs.io/en/stable/api.html)의
Argon2id RFC 9106 low-memory 프로필을 사용합니다. 실제 서버 해시 비용 벤치마크는 별도입니다.

### 회원가입·이메일 인증 (기본 비활성화)

- `GET /api/v1/policies/current`: 현재 정책 URL·버전·시행 시각
- `POST /api/v1/auth/registrations`: 가입 및 인증 메일 예약 (202)
- `POST /api/v1/auth/email-verifications`: 인증 메일 재요청 (202)
- `POST /api/v1/auth/email-verifications/confirm`: 토큰과 가입 비밀번호 확인 (204)

대상 연령과 보호자 절차, 실제 정책 문서가 미정인 현재는 가입을 공개하지 않습니다.
`REGISTRATION_ENABLED=false`가 기본이며 미설정 정책/메일/차단 목록은 안전한 503을 반환합니다.
토큰은 회원가입 응답에 넣지 않으며 SMTP 수신함에서 확인합니다. 인증 성공은 자동 로그인이 아닙니다.

로컬 실행은 `.env`에 `deploy/signup.env.example`의 항목을 추가합니다. 실제 승인된 정책 URL은 HTTPS,
시행 시각은 timezone을 포함해야 합니다. `example.invalid`는 허용하지 않습니다.
`MAIL_WEB_ORIGIN`은 `ALLOWED_ORIGINS`의 한 값이며 메일 링크는 고정 경로
`/verify-email#token=...`입니다. 프런트는 fragment를 메모리로 옮긴 뒤 주소에서 지우고,
가입 비밀번호와 함께 인증 완료 API에 POST해야 합니다. 토큰을 query/로그/분석 도구로 보내지 않습니다.

개발 메일함은 [Mailpit](https://mailpit.axllent.org/docs/install/docker/)을 사용합니다.

```bash
docker compose -f deploy/compose.mailpit.yml up -d
# 로컬 .env: SMTP_HOST=127.0.0.1, SMTP_PORT=1025, SMTP_SECURITY=plain
# SMTP_FROM과 허용된 MAIL_WEB_ORIGIN도 설정
uv run python -m app.mail_worker
```

메일함은 http://localhost:8025 에서 확인하며 외부로 메일을 전달하지 않습니다.
평문 SMTP는 localhost 또는 개발용 mailpit 호스트만 허용합니다. 실제 공급자는 인증서 검증이 있는
STARTTLS 또는 TLS를 사용합니다. 공급자/발신 주소 설정은 아직 미완료입니다.

신규 비밀번호는 15~128자 원문 그대로 검사합니다. `PASSWORD_BLOCKLIST_PATH`는 승인된
유출/일반 암호 차단 목록의 SHA-256 해시 파일(줄마다 64자리 hex, # 주석 허용)입니다.
경로 없음·빈 파일·형식 오류는 가입을 차단합니다. 테스트의 작은 목록은 운영용 목록이 아닙니다.

워커는 DB lease, 사용자/세대 잠금, 해시 토큰 발급 후 커밋, SMTP 전송 순서로 동작합니다.
SMTP 실패는 최대 5회 시도하고 재시도 시 같은 작업의 이전 토큰만 무효화합니다.
재가입·재요청은 세대를 증가시켜 이전 토큰/대기 작업을 취소합니다.
주소별 15분 3회 예약/전송 제한은 재시도에도 적용됩니다. 202는 메일 도착 보장이 아닙니다.
프로세스 종료 직전 전송 여부가 불명확하면 메일이 중복 도착할 수 있으며 최신 유효 링크를 사용합니다.

`uv run python -m app.mail_worker --once`는 한 작업, `--cleanup`은 마지막 가입 요청 후
7일이 지난 미인증 계정·동의·토큰·메일 작업을 정리합니다. 상시 워커는 1시간마다 정리도 실행합니다.

서버에서는 승인 후 배포 폴더에 `signup.env`를 별도 작성하고 `signup-config/`에 차단 목록을 둡니다.
이 파일들은 이미지/저장소에 포함되지 않으며 배포 워크플로가 덮어쓰지 않습니다.
`REGISTRATION_ENABLED=true`, `MAIL_WORKER_ENABLED=true`와 필요한 설정을 갖춘 뒤 배포하면
API와 mail-worker가 함께 갱신됩니다. 워커 옵션을 끄면 기존 워커도 중지합니다.
실제 승인되지 않은 예제 정책이나 임의의 연령 기준으로 활성화하지 않습니다.

### 검사

CI와 같은 검사를 로컬에서 실행합니다.

```bash
uv run ruff check .
uv run ruff format --check .
uv run pytest
```

`TEST_DATABASE_URL`을 지정하면 해당 PostgreSQL로 테스트하고, 없으면 임시 SQLite를 사용합니다. 테스트가 해당 DB의 마이그레이션을 되돌리므로 테스트 전용 DB만 지정합니다.
`TEST_MAILPIT_URL=http://localhost:8025`, `TEST_SMTP_PORT=1025`를 함께 지정하면 실제 SMTP 수신부터 인증·로그인까지 검증합니다. CI는 PostgreSQL 17과 Mailpit 서비스를 함께 사용합니다.

### 브라우저 프록시 통합 검사

격리된 로컬 스택에서 승인값을 모사한 테스트 정책, Mailpit 및 테스트 차단 목록을 설정한 뒤
Nginx를 `http://127.0.0.1:18081`, Mailpit UI를 `http://127.0.0.1:18026`으로 실행합니다.
SMTP 호스트는 Docker 네트워크의 `mailpit:1025`이며 worker도 실행되어야 합니다.
테스트 API는 `ALLOWED_ORIGINS=http://localhost:5173`, `COOKIE_SECURE=false`를 사용합니다.

```bash
# 별도 터미널: 테스트용 Vite 화면과 /api 프록시
npx --yes vite@8.3.6 --config tests/browser/vite.config.mjs
# Chrome 설치가 필요하며 운영 주소에는 실행되지 않는 테스트입니다.
uv run --with playwright python scripts/check_browser_signup.py
```

이 스크립트는 테스트 계정을 생성하고 실제 브라우저의 HttpOnly 쿠키, CSRF/세션 회전,
SMTP 수신 링크 인증, 로그인·내 정보·로그아웃 및 쿠키 삭제를 확인합니다.
제품 프런트 화면이나 실제 정책/메일 공급자 검증을 대신하지 않습니다.

### 환경 변수

| 이름 | 필수 | 설명 |
| --- | --- | --- |
| `DATABASE_URL` | Y | DB 접속 주소 |
| `CSRF_SECRET_KEY` | Y | CSRF 토큰 서명 키 (32자 이상) |
| `ALLOWED_ORIGINS` | N | 쓰기 요청을 허용할 Origin (쉼표로 구분) |
| `COOKIE_SECURE` | N | 쿠키 `Secure` 사용 여부 (기본값 `true`, HTTP 개발 환경에서만 `false`) |

실제 값은 저장소에 커밋하지 않습니다. 필수 값이 없거나 DB, 마이그레이션이 준비되지 않으면 health가 503을 반환합니다.

## 프로젝트 구조

```text
app/
  api/v1/      API 라우터
  core/        설정, 공통 오류 응답, 미들웨어
  db/          DB 연결, 준비 상태 확인
migrations/    Alembic 마이그레이션
tests/         테스트
deploy/
  compose.yml      서버 컨테이너 구성 (nginx, api, db)
  nginx.conf       Nginx 설정
  deploy.sh        배포 스크립트
  server-setup.sh  서버 초기 세팅 스크립트
.github/workflows/
  ci.yml       PR 검사
  deploy.yml   자동 배포
```

## CI/CD

### 흐름

```text
feature/* → PR → dev  → CI → 이미지 저장 → dev 환경 배포
dev → PR → main       → CI → 이미지 저장 → main 환경 배포
```

- PR 검사와 이미지 빌드는 GitHub 호스팅 러너에서 실행합니다.
- 서버 배포는 서버에 설치한 self-hosted runner(`malbom-deploy` 라벨)에서 실행합니다. 이 러너에서는 PR 코드를 실행하지 않습니다.
- 운영 Nginx는 웹 전용 러너(`malbom-web-deploy`)가 게시하는 `/opt/malbom-web`을 읽기 전용으로 마운트합니다. 첫 설치에서는 WAS를 먼저 배포한 다음 웹 빌드를 게시합니다.
- 운영의 `/avatar/`와 `/api/tts`는 Compose 내부의 아바타 서비스(8766)로 연결합니다. 웹, 모델 파일, 문장 시범 음성은 같은 출처에서 제공합니다.
- main에는 배포 가능한 버전만 병합하고, 기능 단위 테스트는 dev 환경에서 합니다.

### 환경

| 항목 | dev | main |
| --- | --- | --- |
| 외부 포트 | 8080 | 80 |
| 서버 폴더 | `/opt/malbom-dev` | `/opt/malbom-prod` |
| Compose 프로젝트 | `malbom-dev` | `malbom-prod` |
| `localhost` Origin | 허용 | 금지 |
| 쿠키 `Secure` | 끔 | 켬 |

외부에는 Nginx 포트만 공개하고 API와 DB는 내부 네트워크에서만 접근합니다. 공개 운영 전까지 가상 계정과 가짜 데이터만 사용합니다.

### 프런트엔드 연동

MalBom-web은 로컬에서 Vite 프록시로 dev 환경 API를 호출합니다.

```ts
// vite.config.ts
server: {
  proxy: {
    '/api': { target: 'http://<서버 공인 IP>:8080', changeOrigin: true },
  },
}
```

### GitHub Secrets

| 이름 | 설명 |
| --- | --- |
| `DEV_POSTGRES_PASSWORD`, `PROD_POSTGRES_PASSWORD` | DB 비밀번호 (영문, 숫자만 사용) |
| `DEV_CSRF_SECRET_KEY`, `PROD_CSRF_SECRET_KEY` | CSRF 토큰 서명 키 (32자 이상 난수) |

환경 간에 값을 공유하지 않습니다. DB 비밀번호는 첫 배포 때 DB에 저장되므로 시크릿만 바꾸면 접속이 실패합니다.

### 배포 순서와 되돌리기

`deploy/deploy.sh`는 다음 순서로 동작합니다.

1. 새 이미지를 받고 DB를 실행합니다.
2. `alembic upgrade head`를 실행합니다. 실패하면 기존 API를 유지하고 중단합니다.
3. API와 Nginx를 교체하고 Nginx를 거쳐 `/api/v1/health`를 확인합니다.
4. 실패하면 이전 이미지로 자동으로 되돌리고 배포를 실패로 처리합니다.

수동으로 되돌리려면 문제가 된 PR을 revert해 다시 배포합니다.

마이그레이션은 자동으로 되돌리지 않습니다. 새 마이그레이션이 적용된 뒤에는 이전 버전이 그 스키마를 모르므로 되돌리기가 실패할 수 있어 수동 복구가 필요합니다.

### 서버 초기 세팅

새 서버를 준비할 때 root로 한 번 실행합니다. Docker 설치, 배포 계정 `deploy` 생성, 배포 폴더 생성을 합니다.

```bash
bash server-setup.sh
```

이후 GitHub의 `Settings > Actions > Runners`에서 안내하는 명령으로 `deploy` 계정에 러너를 설치하고, `malbom-deploy` 라벨로 등록한 뒤 root로 `./svc.sh install deploy`, `./svc.sh start`를 실행합니다.

## Branch Convention

작업 브랜치는 `dev`에서 분기하고 `dev`로 병합합니다. `dev`에서 검증한 내용만 `main`으로 병합합니다.

| 기본 브랜치 | 설명 |
| --- | --- |
| `dev` | 개발 통합 브랜치, 병합 시 dev 환경 배포 |
| `main` | 배포 가능한 버전, 병합 시 main 환경 배포 |

형식: `type/작업내용` (작업내용은 영문, 하이픈으로 구분)

예시: `feature/user-login`, `refactor/auth-service`

| 브랜치 | 설명 |
| --- | --- |
| `feature` | 기능 개발 브랜치 |
| `refactor` | 코드 리팩토링 브랜치 |
| `test` | 테스트 코드 추가/보강 브랜치 |
| `chore` | 빌드 설정, 의존성 등 기타 변경 브랜치 |
| `ci` | CI/CD 설정 변경 브랜치 |



## Commit Convention

형식: `type: 한글 설명`

| type | 설명 |
| --- | --- |
| `feat` | 새로운 기능 및 API 추가 |
| `fix` | 버그 수정 |
| `docs` | 문서 수정 (README, API 명세 등) |
| `refactor` | 코드 리팩터링 (기능 변경 없이 코드 구조 개선) |
| `test` | 테스트 코드 추가 및 수정 |
| `chore` | 기타 설정 및 유지보수 작업 |
| `build` | 빌드 설정 및 의존성 관리 |
| `ci` | CI/CD 파이프라인 설정 및 수정 |
| `merge` | 브랜치병합 |

### 규칙

- 제목은 50자 이내, 마침표 없이 작성합니다.
- 제목은 무엇을 했는지 명령형으로 작성합니다.
- 관련 이슈가 있으면 본문에 `#이슈번호`를 남깁니다.

### 예시

```text
feat: 회원가입 API 구현

- 회원가입 요청 및 응답 DTO 추가
- 이메일 중복 확인 로직 구현
- 비밀번호 암호화 및 회원 정보 저장
- 회원가입 API 테스트

#12
```


## 연습 시도 저장·조회 (#11)

| API 이름 | Method / Path |
| --- | --- |
| createPracticeAttempt | POST /api/v1/practice-sessions/{sessionId}/attempts |
| listPracticeAttempts | GET /api/v1/practice-sessions/{sessionId}/attempts?page=1&pageSize=20 |
| getPracticeAttempt | GET /api/v1/practice-sessions/{sessionId}/attempts/{attemptId} |

로그인 쿠키가 필요합니다. POST에는 Origin, X-CSRF-Token, UUID v4 Idempotency-Key,
Content-Type: application/json을 보냅니다. If-Match는 시도 저장에는 필요하지 않습니다.
성공 응답은 201이며 Location으로 단건 조회 주소를 반환합니다.

```json
{
  "practiceDurationMs": 2000,
  "selfRating": "normal",
  "analysisStatus": "succeeded",
  "analysisSummary": {
    "feedbackCards": [{"title": "피드백 예시", "message": "API 검증용 합성 요약입니다."}],
    "soundGraph": {"intervalMs": 100, "levels": [20, 60, 30]}
  }
}
```

- 0.3.0 문서의 **승인 전 제안 스키마**를 개발 기준으로 구현했습니다. 최종 합의와 분석 위치/엔진은 별도입니다.
- 녹음 길이는 정수 1000~300000ms, 세션당 최대 100회입니다. 본문 제한은 64KiB입니다.
- succeeded는 요약 객체가 필수이고 failed는 analysisSummary: null이어야 합니다. 실패 시도도 집계합니다.
- 취소는 API를 호출하지 않습니다. cancelled/pending 상태와 score/audio/video/원본 좌표·미정의 필드는 422입니다.
- 카드 1~5개, 제목 1~40자·메시지 1~200자입니다. NFC/trim 후 HTML·제어문자를 거부합니다.
- soundGraph는 null 또는 intervalMs 10~1000, levels 1~600개(각 정수 0~100)입니다.
- 시도·ordinal·횟수·시간·세션 revision·멱등 응답은 하나의 트랜잭션으로 저장합니다.
- 목록은 ordinal 오름차순입니다. 종료/만료된 본인 세션도 조회할 수 있고 타인 자료는 404입니다.

401이면 동일 사용자로 다시 로그인해 새로운 CSRF 토큰과 **기존 키·기존 본문**으로 재전송합니다.
24시간 내 최초 성공 응답은 세션 종료 후에도 재생되며 집계가 늘지 않습니다. 다른 사용자는 404입니다.
키의 유효 기간이 지난 뒤에는 이전 응답 재생을 보장하지 않습니다. 재시도 전에 목록에서 저장 여부를 확인합니다.
422는 입력을 수정하고, SESSION_NOT_ACTIVE/ATTEMPT_LIMIT_REACHED는 현재 작업을 종료합니다.
IDEMPOTENCY_KEY_REUSED는 다른 요청에 같은 키를 사용한 오류입니다. 진행 중 충돌/네트워크 장애는
동일 요청으로 재시도합니다. 프런트의 sessionStorage 복구 UI 구현은 별도 작업입니다.

재현: `docker compose -f tests/integration/compose.yml up --build -d` 후
`uv run python scripts/run_postman.py --label attempts`.
브라우저 검사는 로컬 Vite 프록시를 켠 뒤 `uv run --with playwright python scripts/check_browser_signup.py --practice`.
제품 web UI·dev 배포 검증과 구분하며, 분석 실행·원본 미디어 업로드 API를 포함하지 않습니다.


검증 결과: PostgreSQL 전체 256개 통과 후 저장/완료·중단 경합과 계약 검사를 추가로 통과했습니다.
Newman 20/20 operation, 51 requests, 215 assertions가 성공했고 실제 Chrome/Vite/Nginx에서도
가입→인증→로그인→시도 저장/재생/목록/단건→완료/중단→이력→로그아웃을 확인했습니다.


## 비밀번호 재설정 (#12, 첫 번째 PR)

| API 이름 | Method / Path | 성공 응답 |
| --- | --- | --- |
| requestPasswordReset | POST /api/v1/auth/password-resets | 202 AcceptedMessage |
| confirmPasswordReset | POST /api/v1/auth/password-resets/confirm | 204, 현재 브라우저 Cookie 삭제 |

두 API 모두 `/auth/csrf`로 받은 Cookie와 X-CSRF-Token, 허용된 Origin 및
Content-Type: application/json이 필요합니다. 로그인하지 않은 상태에서도 사용할 수 있습니다.

```json
{"email": "learner@example.com"}
```

메일의 `/reset-password#token=...`에서 fragment 토큰을 읽어 아래 본문으로 확정합니다.
토큰을 query string이나 로그에 남기지 않습니다. 실제 프런트 재설정 화면은 별도 구현입니다.

```json
{"token": "메일에서 받은 43자 토큰", "newPassword": "a different safe passphrase"}
```

- 인증 완료 계정에만 발송합니다. 없는 계정·미인증 계정·주소별 발송 제한은 같은 202를 반환합니다.
- 가입/인증/복구 요청은 합산 IP당 10회/분, 실제 발송 예약은 주소당 합산 3회/15분입니다.
  발송 생략 시 기존 세대·토큰·작업을 유지하며, 요청만으로 로그인 세션을 폐기하지 않습니다.
- 마이그레이션 0007의 reset_generation으로 이메일 인증과 복구 토큰의 목적·세대를 분리합니다.
  워커 발급 시점부터 15분 유효한 일회용 토큰이며 DB에는 해시만 저장합니다.
- 새 비밀번호는 15~128자, 기존 비밀번호와 달라야 하고 설정된 차단 목록 검사를 통과해야 합니다.
- 성공 시 비밀번호·토큰 소비·세대 증가·모든 기기 인증 세션 폐기·다른 복구 토큰/미완료 작업 취소를
  하나의 트랜잭션으로 처리합니다. 실패하면 모두 롤백합니다. 학습 기록은 보존합니다.
- 자동 로그인하지 않습니다. 브라우저 Cookie도 지우므로 `/auth/csrf`를 새로 요청하고 로그인합니다.
- 만료/사용/폐기/다른 목적 토큰은 400 INVALID_OR_EXPIRED_TOKEN,
  같은 비밀번호/차단 비밀번호는 422 PASSWORD_NOT_ALLOWED입니다.
- 가입 공개 여부나 현재 정책 버전과 독립적으로 동작하며 SMTP·메일 origin·비밀번호 차단 목록 설정은 필요합니다.

로컬 재현: Compose 시작 후 `uv run python scripts/run_postman.py --label password-reset`.
브라우저: Vite 프록시 실행 후
`uv run --with playwright python scripts/check_browser_signup.py --practice --password-reset`.
실제 SMTP는 Mailpit으로만 보내며 제품 UI·운영 메일 공급자·dev 배포 검증과 구분합니다.
로그인 상태 비밀번호 변경은 아래 PR에서 추가했습니다. 탈퇴는 아래 PR에서 추가했습니다. 정책 재동의는 #12의 후속 PR입니다.


## 로그인 상태의 비밀번호 변경 (#12)

`POST /api/v1/users/me/password` (`changePassword`)에 로그인 Cookie, Origin,
X-CSRF-Token, Content-Type: application/json을 보냅니다. If-Match는 필요하지 않습니다.

```json
{
  "currentPassword": "current account passphrase",
  "newPassword": "a different secure passphrase"
}
```

- 현재 비밀번호는 1~128자, 새 비밀번호는 15~128자입니다. 새 비밀번호는 기존과 달라야 하며 차단 목록 검사를 통과해야 합니다.
- 잘못된 현재 비밀번호는 403 CURRENT_PASSWORD_INVALID입니다. 실패 횟수를 커밋한 뒤 오류를 반환합니다.
- 첫 실패부터 15분 동안 사용자별 5회 실패를 허용하고, 이후 확인 요청은 올바른 비밀번호여도
  429 RATE_LIMITED와 남은 Retry-After 초를 반환합니다. 15분 경계부터 새 확인이 가능합니다.
- 마이그레이션 0008의 password_failures에 사용자별 실패 횟수/시각만 저장합니다.
  모든 기기에서 공유하고 재로그인으로 초기화되지 않습니다. 변경/탈퇴용 공통 확인 로직입니다.
- 성공 시 204와 현재 Cookie 삭제를 반환합니다. 비밀번호 저장, revision 증가, 모든 기기 세션 폐기,
  reset_generation 증가, 복구 토큰·미완료 메일 무효화 및 실패 카운터 삭제를 한 트랜잭션으로 수행합니다.
- 이메일 복구 재설정에 성공해도 실패 카운터가 삭제됩니다. 로그인 상태 비밀번호 변경과 복구 재설정이
  같은 비밀번호 교체 로직을 사용합니다. 학습 세션·시도·분석 요약은 보존합니다.
- DB 장애 시 비밀번호·세션·토큰·카운터 변경을 모두 롤백합니다. 잠금 후 로그인 세션을 재확인하므로
  다른 요청이 먼저 로그아웃/재설정/로그인 회전을 완료했다면 만료된 세션으로 변경할 수 없습니다.

검증 명령: `uv run python scripts/run_postman.py --label password-change`.
브라우저: 로컬 Vite 프록시를 실행한 뒤
`uv run --with playwright python scripts/check_browser_signup.py --practice --password-reset --password-change`.
전용 로컬 DB/Mailpit을 사용하며 제품 프런트 화면·dev 배포 검증은 별도입니다.


## 본인 계정 및 학습 기록 삭제 (#12)

`POST /api/v1/users/me/deletion` (`deleteMyAccount`)에 로그인 Cookie, Origin,
X-CSRF-Token, Content-Type: application/json을 보냅니다. If-Match는 필요하지 않습니다.

```json
{"currentPassword": "current account passphrase", "confirmation": "DELETE"}
```

- 현재 비밀번호(1~128자)와 정확한 문자열 DELETE가 필수입니다. 다른 사용자의 ID를 받지 않습니다.
- 비밀번호 변경과 사용자별 실패 5회/15분 제한을 공유합니다. 실패는 403 CURRENT_PASSWORD_INVALID,
  차단 중에는 429 RATE_LIMITED와 Retry-After를 반환합니다. 형식 오류는 422입니다.
- 주소 → 사용자 → 하위 데이터 순서로 잠그고 로그인 세션을 다시 확인합니다.
- 사용자·모든 기기 세션·동의·인증/복구 토큰·메일 outbox·비밀번호 실패 카운터·학습 세션/시도/분석 요약·
  개인 멱등성 기록과 주소 예약 레코드를 한 트랜잭션에서 삭제합니다. 실패하면 전체를 롤백합니다.
- 성공 시 204와 현재 Cookie 삭제를 반환합니다. 이후 이전 Cookie로 개인 API를 호출하면 401입니다.
  공용 콘텐츠와 다른 회원 데이터는 보존합니다. 같은 이메일로 재가입해도 새로운 계정 ID를 사용합니다.
- 삭제 전에 확보한 메일 작업은 계정/세대 확인 때문에 새 토큰을 발급할 수 없습니다.
  이미 외부 SMTP에 전달된 메일 자체를 회수하지는 않지만, 그 토큰으로 복구할 수 없습니다.
- 비밀번호 변경/복구가 먼저 끝났다면 탈퇴 요청은 만료된 세션 때문에 401이 될 수 있습니다.
  최신 비밀번호로 다시 로그인하여 탈퇴합니다. 시도 저장과 경합해도 삭제 후 개인 기록이 남지 않습니다.
- 삭제 대상은 주 DB의 계정 데이터입니다. 공유 호출 제한용 해시 카운터는 기존 만료 정리를 따릅니다.
  운영 로그·백업의 보관/삭제 정책은 기존 명세대로 공개 전 별도 승인 대상입니다.

로컬 검증: `uv run python scripts/run_postman.py --label account-deletion`.
브라우저: Vite 프록시 실행 후
`uv run --with playwright python scripts/check_browser_signup.py --practice --password-reset --password-change --account-deletion`.
컬렉션이 생성한 로컬 테스트 계정만 삭제합니다. 제품 프런트 탈퇴 화면·dev 배포 확인은 별도입니다.


### 현재 정책 재동의

1. 로그인 후 `GET /api/v1/users/me`의 `policyConsentRequired`를 확인한다.
2. `GET /api/v1/policies/current`에서 현재 버전과 문서 URL을 조회하고 사용자에게 동의를 받는다.
3. 로그인 Cookie, Origin, X-CSRF-Token과 함께 아래 본문을 `POST /api/v1/users/me/policy-consents`로 보낸다.
   버전에는 조회한 실제 값을 넣는다. If-Match는 필요 없다.

```json
{"termsVersion":"조회한 약관 버전","privacyVersion":"조회한 개인정보 버전","termsAccepted":true,"privacyAccepted":true}
```

성공·동일 버전 반복 요청은 204다. 이전 버전 요청은 409이므로 현재 정책을 다시 조회한다.
성공 후 프로필을 다시 조회하면 `policyConsentRequired=false`이고 새 연습을 시작할 수 있다.
revision/updatedAt은 그대로이며 재동의 필요 여부가 바뀌면 프로필 ETag가 바뀐다.

로컬 재현: `uv run pytest tests/test_policy_consents.py` (PostgreSQL 경합 검증은 TEST_DATABASE_URL 필요).
전체 API HTTP 회귀 검사는 기존 전용 Compose 스택에서 `uv run python scripts/run_postman.py --label policy-consents`로 실행한다.
제품 프런트 재동의 화면·정책 문구 승인·dev 배포 검증은 별도다.


### 프로필 수정 및 학습량 통계

프로필 수정은 `GET /api/v1/users/me`에서 받은 ETag를 If-Match에 넣어
`PATCH /api/v1/users/me`로 보냅니다. 로그인 Cookie, Origin, X-CSRF-Token이 필요합니다.

```json
{"displayName":"새 이름","preferences":{"largeText":true,"highContrast":false,"reducedMotion":true}}
```

둘 중 하나만 보내도 됩니다. preferences를 보내면 세 항목을 모두 보내야 합니다.
빈 객체/null은 422, If-Match 누락은 428, 오래된 ETag는 412입니다.
412이면 프로필을 다시 조회해 사용자에게 변경 내용을 확인시킨 후 새 ETag로 재요청합니다.
같은 값을 보내면 revision/updatedAt이 바뀌지 않습니다.

`GET /api/v1/users/me/practice-statistics?from=2026-11-01&to=2026-11-08`은 로그인한 본인의 통계입니다.
Asia/Seoul 기준 양끝 포함 1~366일, 활동이 없는 날짜도 0으로 반환합니다.
시작/완료/시도 시각 기준이 서로 다르며, 기간 전체 고유 콘텐츠 수는 일별 고유 수의 합과 다를 수 있습니다.
분석 실패와 중단/만료 세션에 저장된 시도도 포함하며 취소되어 저장하지 않은 시도는 포함하지 않습니다.

검증: `uv run pytest tests/test_profile.py tests/test_statistics.py`.
전체 HTTP 회귀: 전용 Compose 스택에서 `uv run python scripts/run_postman.py --label profile-statistics`.
제품 프런트 UI 및 실제 분석 엔진 검증과는 구분합니다.


### 관리자 콘텐츠 관리

`GET/POST /api/v1/admin/contents`, `GET/PATCH /api/v1/admin/contents/{contentId}`,
`POST /api/v1/admin/contents/{contentId}/publish`, `POST /api/v1/admin/contents/{contentId}/archive`를 제공한다.
member는 403이며 미로그인은 401이다. 생성에는 Idempotency-Key, 수정/게시/보관에는 관리용 상세에서 받은 If-Match가 필요하다.
쓰기에는 로그인 Cookie·Origin·X-CSRF-Token이 필요하다. 게시/보관에는 본문을 보내지 않는다.

초안 가이드가 비어 있으면 게시할 수 없다. published 수정은 즉시 새 revision으로 공개되며 게시 요건을 계속 만족해야 한다.
archived는 수정/복구/재게시하지 않는다. 기존 연습은 저장된 스냅샷을 사용한다.
응답 유실 뒤 412이면 상세를 다시 조회하여 이미 반영됐는지 확인한다.

이미지가 필요하면 서버의 `signup.env`에 `CONTENT_IMAGE_HOSTS=승인된호스트1,승인된호스트2`를 설정하고 재배포한다.
호스트 미설정 상태에서도 image=null인 텍스트 가이드의 생성/게시는 가능하다.

관리자 권한 부여/회수는 공개 API로 제공하지 않는다. 서버 운영자가 대상 환경과 기존 인증 완료 계정의 ID를 확인한 뒤,
DB 트랜잭션에서 해당 users 행을 FOR UPDATE로 잠그고 role을 member/content_admin으로 변경한다.
실제 역할 변경 시 revision을 1 증가시키고 updated_at을 서버 시각으로 갱신하며 해당 사용자의 auth_sessions를 삭제한다.
대상·실행자·사유를 운영 기록에 남긴 뒤 재로그인으로 권한을 확인한다. 회원가입 입력으로 role을 부여하지 않는다.

`uv run pytest tests/test_admin_contents.py`로 기능·권한·경합을 검증한다(PostgreSQL은 TEST_DATABASE_URL 필요).
전체 HTTP 회귀는 전용 Compose 스택에서 `uv run python scripts/run_postman.py --label admin-contents`.
관리자 fixture는 로컬 회귀 DB에만 생성되며 dev/main에 관리자나 테스트 계정을 자동 생성하지 않는다.


0009 적용 후 0008 이미지로 되돌릴 때 기존 배포 스크립트는 DB를 자동 downgrade하지 않습니다.
이전 이미지의 health는 마이그레이션 번호가 다르면 실패합니다. 수동 복구 시 새 이미지의 Alembic으로
0008 downgrade를 실행한 뒤 이전 이미지로 복구해야 합니다. 이때 관리자 생성 멱등 캐시는 사라지지만
콘텐츠와 기존 연습 세션/시도/세션 멱등 캐시는 보존됩니다. 정상 배포에는 downgrade를 실행하지 않습니다.

### 호출 제한 만료 조회 인덱스 (0010)

`rate_buckets.window` 인덱스로 활성 카운터가 많고 만료 대상이 적을 때 전체 테이블 조회를 줄입니다. 호출 제한 정책과 카운터 값은 바뀌지 않습니다. 인덱스 생성 중에는 DB 쓰기 잠금이 발생합니다. 현재 자동 배포는 기존 API를 중지하지 않고 마이그레이션하므로 카운터가 많은 환경에서는 쓰기 요청이 잠시 대기할 수 있습니다. 큰 테이블은 점검 시간에 writer를 중지하고 적용해야 합니다. 이전 이미지로 되돌릴 때는 writer를 중지한 상태에서 0010 이미지의 Alembic으로 `downgrade 0009`를 실행한 후 이전 이미지를 시작해야 합니다(health의 head 일치 검사). 이 downgrade는 인덱스만 제거하며 카운터를 삭제하지 않습니다.

### 만료된 멱등 응답 캐시 정리

멱등 쓰기 요청은 사용자 잠금과 세션 재확인 후 본인의 24시간 만료 캐시를 최대 100개씩 정리합니다. 유효한 최초 응답은 계속 재생하며 원본 세션·시도·콘텐츠는 삭제하지 않습니다. 정리는 해당 요청과 같은 트랜잭션으로 처리하므로 요청 실패 시 함께 rollback됩니다. 요청이 없는 사용자의 캐시는 이 방식만으로 정리되지 않습니다.

### 미인증 계정 정리 조회량

메일 워커의 기존 7일 미인증 계정 정리는 후보를 사용자 ID 순서로 최대 100개씩 읽습니다. 앞선 후보를 삭제해도 다음 후보가 건너뛰어지지 않도록 offset 대신 마지막 ID 이후를 조회합니다. 후보 조회 연결을 반환한 후 기존 주소→사용자 잠금 및 상태 재확인을 수행합니다. 정리 주기·7일 기준·삭제 데이터 범위는 그대로입니다.
                                           |

