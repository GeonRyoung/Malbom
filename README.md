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
| <img src="MalBom-web/docs/screenshots/mockup-macbook-login.png" width="380" alt="치료사 로그인 화면"/> | <img src="MalBom-web/docs/screenshots/mockup-ipad-entry.png" width="300" alt="아동 입장 화면"/> | <img src="MalBom-web/docs/screenshots/mockup-iphone-feedback.png" width="130" alt="보호자 피드백 관리 화면"/> |

## 🌟오픈소스 활용 및 기여

MalBom의 한국어 입모양 가이드는 오픈소스 음성 합성 엔진 [chimera-vocal-synth](https://github.com/jamesondh/chimera-vocal-synth)(MIT, Copyright (c) 2026 Jameson Hodge)를 WebAssembly로 가져와 사용합니다. 연동 방법과 라이선스 고지는 [src/chimera/README.md](MalBom-web/src/chimera/README.md)에 정리했습니다.

오픈소스를 사용하는 중 발견한 문제를 직접 고쳐 upstream에 기여했습니다.

- [#109 Korean: correct 밟- before consonants and ㅎ](https://github.com/jamesondh/chimera-vocal-synth/pull/109) (병합됨) — 한국어 발음 변환에서 `밟-`이 자음 앞에서 받침 /l/로 잘못 단순화되던 문제를 고쳤습니다. 예를 들어 `밟다`는 [밥따]로, `밟는`은 [밤는]으로, `밟히다`는 [발피다]로 소리 나도록 바로잡았고, 회귀 테스트를 함께 추가했습니다.

## 🏆Awards

- 2026 Y.A.B 해커톤 대상
- 2026 창업 아이디어 챌린지 최우수상 (1st)

---

## 목차

- [역할과 기기 설계](MalBom-web/docs/roles-and-devices.md)
- [개발 방식](MalBom-web/docs/development-approach.md)
- [기술 스택](MalBom-web/docs/tech-stack.md)
- [개발 가이드](#개발-가이드): 실행 방법 · 프로젝트 구조 · Branch Convention · Commit Convention
- [TEAM](#team)

## 개발 가이드

<details>
<summary><b>실행 방법</b></summary>

### 기기 내 발음 인식 모델

같은 상위 폴더의 `MalBom-ai`에서 OLKAVS 원본 체크포인트와 Oxford 입 영상 체크포인트를 준비합니다.
AI 실험용 Python 환경에 `onnx==1.17.0`을 설치한 뒤 다음 명령을 `MalBom-ai`에서 실행합니다.

```bash
python experiments/g2pk2/export_browser.py ../MalBom-web/public/models/olkavs-g2pk2-epoch7-v1
```

생성한 모델은 약 229 MB이며 Vite 빌드에 정적 파일로 포함됩니다. HTTPS 또는 localhost에서 카메라와 마이크를 허용하면 브라우저 워커가 음소를 인식합니다. WAS에는 모델 버전, 시간, 음소별 ID·구간·신뢰도를 보냅니다.

### 운영 자동 배포

`main`에 병합되면 CI가 Git LFS로 ONNX 모델을 받고 웹을 빌드합니다. 두 모델의 SHA-256을 확인한 뒤 같은 실행의 빌드 산출물을 네이버 클라우드에 게시합니다. PR에서는 CI 검사만 실행합니다.

- WAS 운영 Nginx는 `/opt/malbom-web`을 읽기 전용으로 마운트합니다. 웹 저장소 전용 러너(`malbom-web-deploy`)는 이 경로에 정적 파일을 게시합니다. 첫 웹 배포 전에 WAS의 마운트와 SPA 경로 설정을 반영합니다.
- 웹 코드를 병합할 때 `public/models/olkavs-g2pk2-epoch7-v1/model.json`과 Git LFS로 추적하는 `mouth.onnx`, `phones.onnx`를 함께 포함합니다.
- 입모양 가이드는 같은 출처의 `/avatar/`에서 MakeHuman 모델을 불러오고 `/api/tts`에 선택한 연습 텍스트를 보내 시범 음성과 입모양을 재생합니다. 연습 녹음은 기기에서 처리합니다. 카메라·마이크와 운영 로그인에는 HTTPS 도메인 및 해당 출처에 맞는 WAS 설정이 필요합니다.
- 배포는 새 커밋의 파일과 WAS 상태를 확인한 뒤 `index.html`을 교체합니다. 교체 직후 `/` 또는 `/kid/practice/recording` 검사가 실패하면 직전 진입 파일로 복구합니다.

### 요구 사항

- Node.js 22 이상 (권장: 24, `.nvmrc` 참고)
- npm 10 이상
- 백엔드(MalBom-was) API 서버 주소

### 설치 및 실행

```bash
# 저장소 클론
git clone https://github.com/MoMuSE-AI/MalBom-web.git
cd MalBom-web

# 의존성 설치
npm install

# 환경 변수 파일 준비 (아래 '환경 변수' 참고)
cp .env.example .env.local

# 개발 서버 실행 (http://localhost:5173)
npm run dev

# 프로덕션 빌드
npm run build
```

### 스크립트

| 명령어                 | 설명                                 |
| ---------------------- | ------------------------------------ |
| `npm run dev`          | 개발 서버 실행                       |
| `npm run build`        | 타입 검사 후 프로덕션 빌드 (`dist/`) |
| `npm run preview`      | 빌드 결과물을 로컬에서 미리보기      |
| `npm run lint`         | oxlint로 코드 검사                   |
| `npm run typecheck`    | TypeScript 타입 검사                 |
| `npm test`             | 테스트 한 번 실행 (Vitest)           |
| `npm run test:watch`   | 파일을 고칠 때마다 테스트 다시 실행  |
| `npm run format`       | Prettier로 전체 파일 포맷팅          |
| `npm run format:check` | Prettier 포맷 검사 (수정하지 않음)   |

### 환경 변수

> 실제 값은 저장소에 커밋하지 않습니다. `.env.local`에 작성하세요. (`.env.local`은 `.gitignore`에 포함되어 있습니다.)

| 변수                    | 설명                                                                            | 예시                    |
| ----------------------- | ------------------------------------------------------------------------------- | ----------------------- |
| `VITE_API_PROXY_TARGET` | **필수.** 개발 서버가 `/api` 요청을 전달할 백엔드(MalBom-was) 주소. 기본값 없음 | `http://localhost:8080` |

> 기본값이 없는 이유: 흔한 포트를 기본으로 두면 이 PC의 다른 앱 백엔드가 대신 응답하고, 로그인 정보가 엉뚱한 서버로 전달될 수 있습니다. 값이 없으면 `npm run dev`가 오류로 멈춥니다.

### API 연동

API는 동일 origin의 `/api/v1`을 기준으로 합니다. 백엔드에 CORS 설정이 없으므로 개발 중에는 Vite 개발 서버가 `/api` 요청을 `VITE_API_PROXY_TARGET`으로 프록시합니다. 프론트 코드에서는 `fetch('/api/v1/...')`처럼 상대 경로로 호출합니다.

연결 확인 예시:

```bash
curl http://localhost:5173/api/v1/health
```

> 백엔드는 쓰기 요청의 Origin을 검사합니다(`ALLOWED_ORIGINS`). 개발 서버 포트를 `5173`으로 고정했으므로, 연결하는 백엔드의 `ALLOWED_ORIGINS`에 `http://localhost:5173`이 포함되어 있어야 합니다. 5173 포트가 이미 사용 중이면 개발 서버가 실행되지 않습니다.

> 프록시는 `npm run dev`에서만 동작합니다. 배포 환경에서는 같은 origin으로 묶이도록 별도 설정이 필요합니다.

</details>

<details>
<summary><b>프로젝트 구조</b></summary>

```text
MalBom-web/
├── public/              # 정적 파일 (favicon 등)
├── src/
│   ├── assets/          # 이미지 등 정적 리소스
│   ├── App.tsx          # 최상위 컴포넌트
│   ├── main.tsx         # 앱 진입점
│   └── index.css        # 전역 스타일
├── index.html           # HTML 진입점
├── vite.config.ts       # Vite 설정 (React 플러그인, /api 프록시)
├── tsconfig*.json       # TypeScript 설정
├── .oxlintrc.json       # oxlint 설정
├── .prettierrc          # Prettier 설정
├── .editorconfig        # 에디터 공통 설정
├── .nvmrc               # Node.js 버전
└── .env.example         # 환경 변수 예시
```

- `src/chimera/` — CHIMERA wasm 엔진으로 한국어 입모양 가이드를 만드는 모듈입니다. 구조·사용법·라이선스(MIT, Zeroth 유래 모델의 CC BY 4.0 출처)는 [src/chimera/README.md](MalBom-web/src/chimera/README.md)를 참고하세요.

> 화면·기능이 추가되면 `src/` 하위 구조를 이 문서에 함께 갱신합니다.

</details>

<details>
<summary><b>Branch Convention</b></summary>

형식: `type/작업내용` (작업내용은 영문, 하이픈으로 구분)

예시: `feature/user-login`, `refactor/header-component`

| 브랜치     | 설명                                  |
| ---------- | ------------------------------------- |
| `feature`  | 기능 개발 브랜치                      |
| `refactor` | 코드 리팩토링 브랜치                  |
| `test`     | 테스트 코드 추가/보강 브랜치          |
| `chore`    | 빌드 설정, 의존성 등 기타 변경 브랜치 |
| `ci`       | CI/CD 설정 변경 브랜치                |

</details>

<details>
<summary><b>Commit Convention</b></summary>

형식: `type: 한글 설명`

| type       | 설명                                          |
| ---------- | --------------------------------------------- |
| `feat`     | 새로운 기능 및 화면 추가                      |
| `fix`      | 버그 수정                                     |
| `docs`     | 문서 수정 (README 등)                         |
| `refactor` | 코드 리팩터링 (기능 변경 없이 코드 구조 개선) |
| `test`     | 테스트 코드 추가 및 수정                      |
| `chore`    | 기타 설정 및 유지보수 작업                    |
| `style`    | 코드 포맷팅, 세미콜론 등 (로직 변경 없음)     |
| `design`   | UI/CSS 디자인 변경                            |
| `build`    | 빌드 설정 및 의존성 관리                      |
| `ci`       | CI/CD 파이프라인 설정 및 수정                 |
| `merge`    | 브랜치 병합                                   |

### 규칙

- 제목은 50자 이내, 마침표 없이 작성합니다.
- 제목은 무엇을 했는지 명령형으로 작성합니다.
- 관련 이슈가 있으면 본문에 `#이슈번호`를 남깁니다.

### 예시

```text
feat: 로그인 페이지 구현

- 로그인 폼 컴포넌트 추가
- 이메일 형식 및 필수값 유효성 검사 구현
- 로그인 API 연동 및 토큰 저장
- 로그인 실패 시 에러 메시지 표시

#12
```

</details>

## TEAM

|                                                                         김민우                                                                          |                                                                      박건령                                                                       |                                                                  박다래                                                                  |                                                                  오세은                                                                  |                                                                         임현우                                                                          |
| :-----------------------------------------------------------------------------------------------------------------------------------------------------: | :-----------------------------------------------------------------------------------------------------------------------------------------------: | :--------------------------------------------------------------------------------------------------------------------------------------: | :--------------------------------------------------------------------------------------------------------------------------------------: | :-----------------------------------------------------------------------------------------------------------------------------------------------------: |
| <a href="https://github.com/lavermeanyou"><img src="https://avatars.githubusercontent.com/lavermeanyou" width="90" height="90" alt="lavermeanyou"/></a> | <a href="https://github.com/GeonRyoung"><img src="https://avatars.githubusercontent.com/GeonRyoung" width="90" height="90" alt="GeonRyoung"/></a> | <a href="https://github.com/Pdar124"><img src="https://avatars.githubusercontent.com/Pdar124" width="90" height="90" alt="Pdar124"/></a> | <a href="https://github.com/ose0919"><img src="https://avatars.githubusercontent.com/ose0919" width="90" height="90" alt="ose0919"/></a> | <a href="https://github.com/dlagusdn0204"><img src="https://avatars.githubusercontent.com/dlagusdn0204" width="90" height="90" alt="dlagusdn0204"/></a> |
|                                                     [lavermeanyou](https://github.com/lavermeanyou)                                                     |                                                    [GeonRyoung](https://github.com/GeonRyoung)                                                    |                                                  [Pdar124](https://github.com/Pdar124)                                                   |                                                  [ose0919](https://github.com/ose0919)                                                   |                                                     [dlagusdn0204](https://github.com/dlagusdn0204)                                                     |
