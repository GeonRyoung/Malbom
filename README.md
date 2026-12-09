# 말봄 · MalBom

말봄은 청각장애 아동이 **입술과 혀의 움직임을 보며 말하기를 연습하고, 치료사가 그 기록을 바탕으로 보호자에게 피드백을 보내는 웹 서비스**입니다. 센터에서 정한 연습 과제를 가정에서도 이어갈 수 있도록 치료사, 아동, 보호자의 화면을 연결했습니다.

| 치료사 · 데스크톱 | 아동 · 아이패드 | 보호자 · 휴대폰 |
| :---: | :---: | :---: |
| <img src="MalBom-web/docs/screenshots/mockup-macbook-login.png" width="380" alt="치료사 데스크톱 로그인 화면"> | <img src="MalBom-web/docs/screenshots/mockup-ipad-entry.png" width="300" alt="아동 아이패드 입장 화면"> | <img src="MalBom-web/docs/screenshots/mockup-iphone-feedback.png" width="130" alt="보호자 휴대폰 피드백 화면"> |
| 학습자를 초대하고 과제를 배정합니다. | 오늘의 과제를 열고 발음을 따라 합니다. | 연습 기록과 치료사의 피드백을 확인합니다. |

## 과제 하나가 피드백이 되기까지

1. 치료사가 연습할 낱말이나 문장을 배정하면 연결된 아이패드의 ‘오늘의 학습’에 나타납니다.
2. 아동은 아바타의 입모양을 보고 따라 합니다. 브라우저가 마이크 음성과 입 주변 영상을 함께 분석해 어떤 음소가 어느 구간에서 관측됐는지 추정합니다.
3. 서버는 기기가 보낸 음소 관측값을 목표 발음과 비교합니다. 치료사는 음절별 차이와 해당하는 발음 규칙의 근거를 살펴보고, 보호자에게 공유할 피드백을 작성합니다.

일반 분석 요청에는 모델 버전과 시간, 음소별 ID·구간·신뢰도가 담깁니다. 치료사가 원음을 듣는 기능은 보호자가 별도로 동의한 경우에 사용하는 경로입니다. [역할별 화면 설계](MalBom-web/docs/roles-and-devices.md) · [분석 API와 데이터 흐름](MalBom-was/README.md)

## 시스템 구성

```mermaid
flowchart LR
    AI["AI · 한국어 음소 모델 학습"] -->|"ONNX 모델 2개"| Web["Web · 아이패드에서 음소 추론"]
    Web -->|"목표 문구에 대한 음소 관측값"| WAS["WAS · 연습 세션과 분석 작업"]
    WAS --> Worker["분석 워커 · 목표 발음과 비교"]
    RAG["RAG · 발음 규칙과 근거 조회 패키지"] -->|"규칙·출처"| Worker
    Worker --> DB[("PostgreSQL · 연습 결과")]
    DB --> Review["치료사 검토"]
    Review --> Family["보호자 피드백"]
```

| 폴더 | 기술과 읽을 거리 | 팀 원본 |
| --- | --- | --- |
| [MalBom-web](MalBom-web/README.md) | React·TypeScript 앱의 역할별 라우팅, Web Worker의 ONNX 추론, CHIMERA 입모양 가이드 | [MalBom-web](https://github.com/MoMuSE-AI/MalBom-web) |
| [MalBom-was](MalBom-was/README.md) | FastAPI와 PostgreSQL로 연결한 과제·기기·연습 기록, 비동기 분석과 피드백 공개 | [MalBom-was](https://github.com/MoMuSE-AI/MalBom-was) |
| [MalBom-ai](MalBom-ai/README.md) | g2pk2 목표 음소 생성, 시청각 인코더와 CTC 출력층 학습, 브라우저 모델 내보내기 | [MalBom-ai](https://github.com/MoMuSE-AI/MalBom-ai) |
| [MalBom-rag](MalBom-rag/README.md) | 발음 규칙과 음소 문맥에 맞는 근거 조회, 출처·검수 상태 관리, WAS용 Python 패키지 | [MalBom-rag](https://github.com/MoMuSE-AI/MalBom-rag) |

## 박건령의 기여

- **기기 내 음소 인식** — 한국어 발음 변환과 시청각 모델 실험을 묶고, 학습 결과를 브라우저용 ONNX 모델로 내보내는 경로를 구현했습니다. [AI 구현 커밋](https://github.com/GeonRyoung/Malbom/commit/426902d87c579e57ac79192d5755f5f6bede9479)
- **연습 화면 연동** — 치료사가 배정한 문구와 자유 입력 문구를 실제 API에 연결하고 아동 화면에서 CHIMERA 입모양 시범을 볼 수 있게 했습니다. [Web 구현 커밋](https://github.com/GeonRyoung/Malbom/commit/8c462a0eab35703249a6a75471a80ba4170ba91b)
- **치료사 검토 도구** — 관측된 발음 차이를 음절 단위로 묶고 앞뒤 음소와 표기에 맞는 설명 근거를 찾도록 조회 패키지와 서버를 연결했습니다. [RAG 구현 커밋](https://github.com/GeonRyoung/Malbom/commit/e98040a3cc6c8548993d8b0cd33305a351eb5928) · [WAS 구현 커밋](https://github.com/GeonRyoung/Malbom/commit/1a63a22fb157ce6c67417c4a1a0897692fea13e8)

## 수상과 오픈소스 기여

- 2026 Y.A.B 해커톤 **대상**
- 2026 창업 아이디어 챌린지 **최우수상**
- 입모양 가이드에 활용한 오픈소스 CHIMERA에서 ‘밟다’와 ‘밟히다’의 발음 변환을 바로잡고 회귀 테스트를 추가했습니다. 수정 사항은 원 프로젝트에 병합됐습니다. [병합된 PR #109](https://github.com/jamesondh/chimera-vocal-synth/pull/109) · [사용한 자산과 라이선스](MalBom-web/src/chimera/README.md)

## 팀

[김민우](https://github.com/lavermeanyou) · [박건령](https://github.com/GeonRyoung) · [박다래](https://github.com/Pdar124) · [오세은](https://github.com/ose0919) · [임현우](https://github.com/dlagusdn0204)

팀 원본의 Web·AI·RAG `main`과 WAS `dev`를 폴더별로 통합했습니다. 원본 커밋의 작성자와 해시를 보존했고, 기본 브랜치에 병합되지 않았던 작업은 `archive/<구성요소>/<원본 브랜치>` 태그에서 확인할 수 있습니다. 자료별 이용 조건과 내부 시험 범위는 [RAG 기술 문서](MalBom-rag/README.md)에 정리했습니다.
