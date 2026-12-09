# MalBom Web

치료사가 데스크톱에서 배정한 과제를 아동이 아이패드에서 연습하고, 보호자는 휴대폰으로 결과와 피드백을 확인합니다. 세 역할은 하나의 React 앱을 공유합니다. 아동의 발음 연습에서는 브라우저가 카메라 영상과 마이크 음성으로 음소를 추정하고, WAS가 추정 결과를 받아 과제와 연습 기록에 연결합니다.

[프로젝트 소개](../README.md) · [역할과 기기 설계](docs/roles-and-devices.md) · [팀 Web 원본](https://github.com/MoMuSE-AI/MalBom-web)

## 화면과 API 구조

| 영역 | 설계와 구현 |
| --- | --- |
| 세션과 역할 | 앱을 열면 쿠키로 사용자 또는 연결된 아이패드의 세션을 복원합니다. 사용자 계정은 서버가 알려준 기관·가족 관계로 역할을 정하고, 연결된 아이패드는 아동 화면으로 진입합니다. [AuthProvider](src/auth/AuthProvider.tsx) · [RoleProvider](src/roles/RoleProvider.tsx) |
| 라우팅 | React Router의 보호 경로와 역할 가드가 접근을 확인한 뒤 치료사·보호자·아동 레이아웃을 엽니다. 각 역할의 화면은 필요한 시점에 불러옵니다. [라우터](src/routes/router.tsx) · [역할별 경로](src/routes/roleRoutes.tsx) |
| API 클라이언트 | 같은 출처의 `/api/v1`을 호출합니다. 쓰기 요청의 CSRF 토큰, 응답 형식 검증, 세션 만료와 서버 오류 처리를 한곳에 모았습니다. [API 클라이언트](src/api/client.ts) |

## 한 번의 발음 연습이 처리되는 과정

1. **시범 보기.** 연습할 단어나 문장을 선택하면 `/avatar/`의 아바타로 입모양을 확인할 수 있습니다. 측면 가이드에서는 별도 워커가 CHIMERA WebAssembly 엔진으로 음소 구간과 초당 30장의 조음 프레임을 계산해 혀와 입술의 움직임을 보여줍니다. [학습 지도 화면](src/pages/kid/KidGuidePage.tsx) · [측면 가이드 엔진](src/chimera/README.md)
2. **입모양과 음성 수집.** 카메라와 마이크를 허용하면 미리보기 중앙의 입 영역을 96×96 흑백 프레임으로, 마이크 입력을 14.4 kHz 단일 채널 파형으로 변환합니다. MediaPipe 얼굴 랜드마크는 별도로 입모양 보정·추적에 사용합니다. [캡처](src/practice/capturePhoneClip.ts) · [추적](src/tracking/useMouthTracking.ts)
3. **기기 안에서 음소 추론.** Web Worker에서 ONNX Runtime Web을 실행합니다. `mouth.onnx`가 영상 특징을 추출하고, `phones.onnx`가 특징과 음성 파형을 함께 읽습니다. 연속된 같은 음소를 묶어 시작·종료 시각과 신뢰도를 계산합니다. [추론 워커](src/practice/phoneInference.worker.ts)
4. **결과 저장.** 원본 영상과 음성은 기기에서 처리합니다. 웹은 모델 버전, 연습·발화 시간, 음소 ID·구간·신뢰도를 WAS로 전송합니다. 분석 작업의 상태를 조회한 뒤 저장된 연습 결과를 표시합니다. 저장 재시도 시 같은 요청 키를 사용합니다. [녹음과 재시도](src/pages/practice/usePhoneTake.ts) · [분석 API](src/api/phoneAnalysis.ts)

## 개발 가이드

Node.js 22 이상(권장 24), npm 10 이상과 실행 중인 말봄 WAS가 필요합니다. 통합 저장소 루트에서 웹 폴더로 이동해 환경을 준비합니다.

```sh
cd MalBom-web
npm ci
cp .env.example .env.local
```

`.env.local`의 `VITE_API_PROXY_TARGET`에 실제 WAS 주소를 입력합니다. WAS의 `ALLOWED_ORIGINS`에 `http://localhost:5173`을 포함한 뒤 `npm run dev`로 시작합니다. Vite가 개발 중 API 및 아바타 경로를 WAS로 전달합니다. 카메라·마이크 연습은 HTTPS 또는 localhost에서 이용할 수 있습니다. [환경 변수 예제](.env.example) · [프록시 설정](vite.config.ts)

- `npm test`로 Vitest 테스트를, `npm run lint`로 oxlint 검사를 실행합니다. `npm run build`는 TypeScript 검사와 Vite 운영 빌드를 수행합니다.
- 발음 추론에는 Git LFS로 관리하는 `mouth.onnx`, `phones.onnx`의 실제 파일이 필요합니다. `npm run build` 후 `node deploy/verify-model.mjs dist`로 두 파일의 SHA-256을 검증할 수 있습니다. 원본 학습 체크포인트로 다시 내보내는 코드는 AI 폴더에 있습니다. [ONNX 내보내기](../MalBom-ai/experiments/g2pk2/export_browser.py) · [모델 버전과 해시](public/models/olkavs-g2pk2-epoch7-v1/model.json)
- 팀 원본에서는 PR에서 코드 검사를 실행하고 `main` 반영 시 LFS 모델을 포함한 빌드를 검증해 Nginx가 읽는 위치에 배포합니다. 이 폴더에 보존한 워크플로는 팀 원본의 배포 구성을 보여줍니다. [팀 CI 설정](.github/workflows/ci.yml)

## 오픈소스 활용 및 기여

한국어 조음 가이드는 Jameson Hodge의 CHIMERA(MIT)를 사용합니다. 한국어 길이 예측 모델에 사용한 Zeroth-Korean의 CC BY 4.0 출처와 배포 고지는 엔진 문서에 정리했습니다. 팀은 `밟다 → [밥따]`, `밟히다 → [발피다]` 등 자음 앞에서 ‘밟-’의 발음이 잘못 변환되던 문제를 수정했고, 회귀 테스트와 함께 upstream에 반영했습니다. [엔진 연동과 라이선스](src/chimera/README.md) · [병합된 PR #109](https://github.com/jamesondh/chimera-vocal-synth/pull/109)
