# 기술 스택

## 기본 구성

| 구분           | 사용 기술  |
| -------------- | ---------- |
| 언어           | TypeScript |
| UI 라이브러리  | React 19   |
| 빌드/개발 서버 | Vite 8     |
| 린트           | oxlint     |
| 포맷터         | Prettier   |
| 패키지 매니저  | npm        |

## 화면·라우팅·테스트

| 구분        | 사용 기술                                            |
| ----------- | ---------------------------------------------------- |
| 라우팅      | React Router                                         |
| 글꼴        | Noto Sans KR, Jua (Fontsource)                       |
| 테스트      | Vitest, Testing Library, jsdom                       |
| 디자인 토큰 | Figma 변수를 옮긴 `src/styles/tokens.css` (CSS 변수) |

## 기기 내 발음 인식·입모양 가이드

카메라 영상은 기기 안에서만 처리하고, 서버에는 음성과 결과만 보냅니다.

| 구분                 | 사용 기술                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 음소 인식            | ONNX Runtime Web(`onnxruntime-web`)로 브라우저 워커에서 모델 실행                                                                     |
| 얼굴·입 추적         | MediaPipe Tasks Vision(`@mediapipe/tasks-vision`)의 얼굴 랜드마크                                                                     |
| 한국어 입모양 가이드 | 오픈소스 음성 합성 엔진 chimera-vocal-synth를 WebAssembly로 사용. 구조와 라이선스는 [src/chimera/README.md](../src/chimera/README.md) |

실행 방법과 모델 준비는 [README의 개발 가이드](../README.md#개발-가이드)에, 오픈소스 활용과 기여는 [README](../README.md#오픈소스-활용-및-기여)에 있습니다.
