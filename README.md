# MalBom

Malbom 프론트엔드 저장소입니다.

## 목차

- [프로젝트 소개](#프로젝트-소개)
- [기술 스택](#기술-스택)
- [실행 방법](#실행-방법)
- [프로젝트 구조](#프로젝트-구조)
- [Branch Convention](#branch-convention)
- [Commit Convention](#commit-convention)

## 프로젝트 소개

<!-- 추가 예정 -->

## 기술 스택

<!-- 추가 예정 -->


## 실행 방법

### 요구 사항

<!-- 추가 예정 -->

### 설치 및 실행

<!-- ```bash
# 저장소 클론
git clone <repository-url>
cd MalBom-web

# 의존성 설치
npm install

# 개발 서버 실행
npm run dev

# 프로덕션 빌드
npm run build
``` -->

### 환경 변수

<!-- > 필요한 환경 변수 목록 (실제 값은 저장소에 커밋하지 않습니다.)
>
> 예: `VITE_API_BASE_URL` - 백엔드(MalBom-was) API 서버 주소 -->

## 프로젝트 구조

<!-- 추가 예정 -->

## Branch Convention

형식: `type/작업내용` (작업내용은 영문, 하이픈으로 구분)

예시: `feature/user-login`, `refactor/header-component`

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
| `feat` | 새로운 기능 및 화면 추가 |
| `fix` | 버그 수정 |
| `docs` | 문서 수정 (README 등) |
| `refactor` | 코드 리팩터링 (기능 변경 없이 코드 구조 개선) |
| `test` | 테스트 코드 추가 및 수정 |
| `chore` | 기타 설정 및 유지보수 작업 |
| `style` | 코드 포맷팅, 세미콜론 등 (로직 변경 없음) |
| `design` | UI/CSS 디자인 변경 |
| `build` | 빌드 설정 및 의존성 관리 |
| `ci` | CI/CD 파이프라인 설정 및 수정 |
| `merge` | 브랜치 병합 |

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
