# MalBom WAS · 연습 기록과 피드백 API

치료사가 배정한 연습 과제와 아동 기기의 발음 분석 결과를 연결하는 백엔드다. 기기가 보낸 음소와 목표 발음을 비교해 시도별로 기록하고, 치료사가 검토·공개한 피드백을 보호자에게 전달한다. 기관·가족 연결, 기기 승인, 오늘의 활동과 보상도 같은 API에서 관리한다.

## 발음 연습 한 번이 기록되는 과정

```mermaid
sequenceDiagram
    participant D as 아동 기기
    participant A as FastAPI
    participant DB as PostgreSQL
    participant W as 분석 워커
    participant C as 음소 비교 서비스
    participant R as 근거 검색 서비스
    D->>A: 연습 세션 시작
    A->>DB: 연습 문구와 콘텐츠 버전 저장
    D->>A: 음소 ID·구간·신뢰도로 분석 작업 요청
    A->>DB: 작업을 대기 상태로 저장
    A-->>D: 202와 작업 ID
    W->>DB: 대기 작업 확보
    W->>C: 목표 문구와 관측 음소 비교
    opt 인용할 근거를 찾을 때
        W->>R: 발음 규칙과 차이가 난 구간 조회
    end
    W->>DB: 작업 결과 및 연습 시도 저장
    D->>A: 작업 ID로 결과 조회
```

- **연습 문구의 버전**을 세션에 복사해 둔다. 이후 콘텐츠가 수정돼도 기록에는 당시 실제로 연습한 문구와 가이드가 남는다. [연습 세션 라우터](app/api/v1/practice.py)
- **분석 작업**은 `Idempotency-Key`로 중복 생성을 막는다. 워커는 PostgreSQL 행을 잠가 작업을 가져오고, 처리 중 중단되면 임대 시간이 지난 작업을 다시 가져온다. 작업 세대를 확인한 뒤 결과를 기록해 늦은 워커의 결과가 덮어쓰는 일을 막는다. [작업 접수](app/api/v1/analysis.py) · [워커](app/analysis_worker.py)
- **분석과 녹음 검토**는 데이터를 다르게 취급한다. 일반 분석에는 기기에서 추출한 음소 관측값을 보낸다. 치료사가 원음을 들어야 하는 경우 보호자의 선택 동의와 서버의 `reviewAudioAllowed` 조건을 만족한 기기만 별도 경로로 녹음을 제출한다. [연동 계약](contracts/README.md) · [검토 권한과 오디오 처리](app/coach/review_audio.py)

## 구성요소와 기술

| 구성요소 | 맡는 일 | 코드 |
| --- | --- | --- |
| API 서버 · Python 3.12, FastAPI, Uvicorn | `/api/v1`에 인증, 기관·기기, 콘텐츠, 연습, 피드백 라우터를 연결한다. 쓰기 요청에는 쿠키 세션, Origin, CSRF 토큰을 확인한다. | [진입점](app/main.py) · [공통 요청 처리](app/core/) |
| 데이터 계층 · PostgreSQL 17, SQLAlchemy, Alembic | 사용자·학습자 관계, 기기 연결, 연습 세션과 시도, 분석 작업을 저장한다. Alembic으로 스키마 변경을 관리한다. | [모델](app/db/) · [마이그레이션](migrations/) |
| 음소 비교·근거 검색 · 내부 FastAPI 서비스 | 목표 발음과 관측 음소를 정렬하고, 차이가 난 구간에 연결할 사전·발음 규칙 근거를 찾는다. | [비교](app/analysis/ai.py) · [근거 검색](app/analysis/rag.py) |
| 피드백 API | 치료사가 담당 학습자의 결과를 검토하고 보호자가 읽을 피드백을 공개한다. | [피드백 라우터](app/api/v1/feedback.py) |
| 메일 워커 | 데이터베이스에 예약한 가입 인증·비밀번호 재설정 메일을 SMTP로 보낸다. | [메일 워커](app/mail_worker.py) |

팀 배포 구성에서는 Nginx가 웹 정적 파일을 제공하고 API 요청을 내부 서비스로 전달한다. 분석 워커, 비교·검색 서비스와 PostgreSQL은 Docker Compose에서 별도 프로세스로 실행한다. 팀 원본의 GitHub Actions는 검사를 통과한 이미지를 GHCR에 올린 뒤 서버에 배포한다. 통합 저장소에서 해당 워크플로는 이 폴더 아래에 보관한다. [Compose 구성](deploy/compose.yml) · [원본 워크플로](.github/workflows/) · [DB 백업과 복원](deploy/BACKUP.md)

## 로컬에서 확인하기

Docker Compose와 `uv`를 준비한다. 통합 저장소 루트에서 다음 명령을 실행하면 테스트용 PostgreSQL, API, 메일함과 분석 서비스가 뜬다.

```bash
cd MalBom-was
docker compose -f tests/integration/compose.yml --profile analysis up --build -d --wait
curl http://localhost:18081/api/v1/health
```

테스트 메일함은 `http://localhost:18026`에서 열 수 있다. HTTP 회귀 검사에는 Node.js와 npm도 필요하다. 마지막 명령은 이 테스트 환경의 컨테이너와 볼륨을 정리한다.

```bash
uv run --frozen python scripts/run_postman.py --label local
docker compose -f tests/integration/compose.yml --profile analysis down --volumes
```

개별 API의 요청 본문과 권한은 [API 계약 안내](contracts/README.md)와 [OpenAPI 초안](contracts/openapi.draft.json)에서 확인할 수 있다. [팀 원본 저장소](https://github.com/MoMuSE-AI/MalBom-was)
