# 말봄 음소 인식 실험 실행과 개인정보 보호형 API 전환

2026-11-20 · Malbom-ai · `feature/g2pk2-olkavs-local`

이 브랜치는 g2pk2 라벨링, 허용 발음 비교, OLKAVS 음소 모델, 학습·평가 스크립트, 음절별 피드백과 로컬 웹을 한 곳에서 실행한다. **현재 바로 실행할 수 있는 서비스 연동 단위는 브라우저에서 만든 관측값을 가정한 JSON → 서버 측 목표 생성·비교 → 음절별 결과**다. 실제 카메라에서 브라우저 안에서만 OLKAVS를 돌리는 기능, WAS 작업 큐, 운영 RAG 연동은 아래 단계에서 구현해야 한다.

팀 계약의 출발점은 2026-11-17 노션 초안이다. 이 문서에서 제안한 제한값과 응답 세부 필드는 팀 합의 및 OpenAPI 반영 전까지 로컬 실험 기준이다. [MalBom 발음 분석 API 보완 명세 원문](https://app.notion.com/p/MalBom-API-41b3c427a5c180619587d5f668c9dacb)

## 1. 팀원이 바로 실행하는 방법

Windows에서 Python 3.12와 Git을 준비하고 저장소 루트에서 실행한다. PowerShell 스크립트가 실험 전용 가상환경을 만들고 의존성을 설치한다. 최초 설치에는 PyTorch 등 패키지와 g2pk2가 사용하는 NLTK cmudict 다운로드가 필요하다. 모델 추론용 GPU는 기본 라벨·관측값 예제에 필요하지 않다.

```powershell
git fetch origin feature/g2pk2-olkavs-local
git switch feature/g2pk2-olkavs-local
.\experiments\g2pk2\start.ps1
```

[로컬 실험 홈](http://127.0.0.1:8774/)에서 **관측값 예제 실행**을 누른다. 목표 문장 ‘밤’은 서버가 선택하고, 예제는 ‘반’에 해당하는 관측값을 보낸다. 화면에서 받침 ㅁ과 ㄴ의 차이와 [밤]으로 다시 읽으라는 안내를 확인한다. 같은 화면에서 직접 입력한 문장의 g2pk2 정규화와 허용 발음도 확인할 수 있다. Ollama의 `qwen3:8b`가 있으면 여러 차이 중 요약할 관측을 하나 고른다. 단일 차이 또는 LLM 연결 실패 시에도 코드가 동일한 형식의 설명을 반환한다.

```powershell
curl.exe -sS -H "Content-Type: application/json" --data-binary "@experiments/g2pk2/examples/observations.json" http://127.0.0.1:8774/api/compare-observations
```

기본 모드의 계약 검증은 서버를 실행한 채 다른 터미널에서 `python experiments/g2pk2/check_observations.py`로 수행한다. 등록된 모델·음소 ID, 대치/생략, 중복 삽입 정답 처리, 빈 관측, 알 수 없는 필드, 잘못된 시간·신뢰도, 비JSON 입력, 미디어 차단을 검사한다.

개발자가 소유한 시험 영상으로 Python 기준 모델을 비교할 때는 아래처럼 로컬 연구 모드를 **직접** 켠다. 이 모드에서는 브라우저가 영상을 이 PC의 Python 서버로 보내므로 운영 Web의 처리 경로로 사용할 수 없다. 주소는 루프백에 바인딩되며 기본 모드는 미디어 POST를 본문을 읽기 전에 거절한다.

```powershell
.\experiments\g2pk2\start.ps1 -LocalMedia -TransferDir D:\MalBom\transfer -RunDir D:\MalBom\olkavs-g2pk2 -Port 8775
```

- `-TransferDir` 아래에 정해진 해시의 `checkpoints/audio_visual.pt`, `checkpoints/oxford_visual_frontend.pt`를 둔다. 모델 테스트의 ‘내 영상’에서 문장 입력 → 녹화 → 입 영역 지정 → 분석 → 음절 선택 → 구간 재생을 확인한다. 이 두 대형 인코더는 기존 프로젝트의 로컬 모델 자산이다.
- `-RunDir`은 준비된 검증 샘플용이다. `av-cache/meta.json`, `av-cache/features.f32`, `labels/validation.jsonl` 및 연결된 `phone_av_full` 번들이 필요하다. 번들 위치가 옮겨졌으면 `MALBOM_SAMPLE_MEDIA`로 지정한다. 검증 샘플 없이 본인 영상만 시험할 때는 `-RunDir`을 생략할 수 있다.
- 이미 의존성이 설치된 인터프리터는 `-Python <python.exe 경로>`로 지정할 수 있다. 외부 장비는 체크포인트와 코퍼스 접근 권한을 각자 준비한다.

## 2. 포함한 결과와 재현 범위

| 구분 | 브랜치의 구성 |
|---|---|
| 발음 라벨 | g2pk2 0.0.3, python-mecab-ko, 확인된 숫자·영문 읽기 정규화, 초성 무음 ㅇ 제외와 종성 ㅇ 보존, 사전·형태소·문맥에 따른 대표/허용 발음 |
| 모델 | 기존 구조를 유지한 epoch 7 CTC 출력층 `finetune/best.pt`, 설정과 평가값, 46개 음소 + blank. 준비된 OLKAVS AV 특징으로 8 epoch 학습 |
| 평가 | 학습 31,751 / 검증 4,924 / 테스트 4,379문장. 등록된 복수 발음 허용 시 테스트 PER 3.877% → 2.797%. 이 값은 약한 목표 라벨 대비 음소 오류율이다. 아동의 실제 발음 오류 탐지 정확도는 별도 검증 대상이다. |
| 회귀 기준 | 모델 SHA-256 `86fa9e9ecea6cbc9787869de425e290a4e3706b9bc61f2b8a188ad2262ec9148`. 앱 시작 시 모델 해시와 음소 순서를 검사한다. 원래 best.pt는 비교 기준으로 보존한다. |
| 감사 자료 | 사전 보정·허용 발음 사전과 출처, 변환기 대조 집계, 검증 보고, 전수 라벨 및 실패·검토 원장 생성 코드. 발화 원문, 화자별 예측 원장, 음성·영상·프레임·특징 캐시는 권한이 있는 로컬 보관소에서 사용한다. |

재학습 시 `MALBOM_RUN_DIR`을 **비어 있는 새 실험 경로**로 잡고 `audit`, `lexicon`, `labels`, `av-cache`를 만든 뒤 이 브랜치의 `audit/preflight.json`을 실행 폴더의 `audit/`에 복사한다. `MALBOM_PRIOR`는 기존 실험 입력 폴더(원본 색인, 사전 XML, 기존 AV 캐시·복원 특징, 대조 벤치마크), `MALBOM_TRANSFER`는 원본 모델 번들이다. `MALBOM_BASE_HEAD`로 기존 출력층 위치를 지정할 수 있다. 실험 폴더에서 `convert.py`, `lexicon.py`, `pack_features.py`, `labels.py`, `finetune.py`, `comparison_and_lists.py`, `verify.py` 순으로 실행한다. 원장의 문장별 제외 사유는 실행 폴더의 `audit/cases.jsonl`, 검증 결과는 `audit/verification.json`에서 확인한다. 대규모 재학습은 CUDA와 원본 캐시를 전제로 한다.

사전 데이터는 국립국어원 한국어기초사전 항목에서 말뭉치에 필요한 표제어·발음형을 골라 형태소 조건과 출처를 연결한 파생 자료다. 사전 파생 부분에는 원자료와 같은 CC BY-SA 2.0 KR을 적용한다. [사전 스냅샷과 출처](https://github.com/spellcheck-ko/korean-dict-nikl-krdict/tree/e7249562dca526461a347eb2cc5a2e67a17c4488) · [이용 조건](https://creativecommons.org/licenses/by-sa/2.0/kr/)

## 3. 운영 데이터 경계

| 담당 | 수행할 일 | 다음 단계로 전달할 값 |
|---|---|---|
| Web | 카메라·마이크 캡처, 입 ROI와 오디오 전처리, AV 추론, CTC blank 제거·반복 병합, 음소 구간·신뢰도 계산. 브라우저 메모리에서 재생 | 모델 버전, 연습·발화 길이, 관측 음소 ID·시작·끝·신뢰도 |
| WAS | 쿠키 세션·소유권·CSRF 검사, 콘텐츠 revision 고정, 작업 생성, 비교 결과 저장, RAG 근거 연결, 최종 판정과 시도·통계 갱신 | AI에는 인증된 내부 호출로 작업 ID, 콘텐츠 사본 및 revision, 모델 버전, 관측값 |
| AI | 사본을 정규화하고 문장 단위로 가장 가까운 허용 발음을 선택. 음소 편집 정렬, 음절 위치·재생 문맥·검토 사유 산출 | WAS에 세그먼트별 비교 결과. RAG에는 필요한 세그먼트와 음소 문맥, 차이 유형, 확인된 규칙 ID |
| RAG·설명 | 승인·이용조건을 확인한 규범이 판정에 필요할 때 검색. WAS가 채택한 결과에 연결된 짧은 관측 설명과 연습 문장 작성 | 근거 ID·출처·상태 또는 근거 부족. 설명 LLM 입력은 설명에 필요한 판정·관측·연습 목표로 제한 |
| Web 결과 | 원문의 해당 음절 또는 경계를 표시하고 선택한 구간을 로컬 버퍼에서 재생 | 종료·취소 시 tracks 중단, AudioContext 종료, Blob URL 해제, 작업 버퍼 폐기 |

운영 입력·로그에서 금지할 값은 원본 음성·영상, WAV/WebM/Base64, 입 좌표·프레임·특징 임베딩이다. 관측 배열은 작업 처리에만 사용하고 일반 요청 로그, 분석 도구, 오류 추적 또는 외부 LLM에 기록하지 않는다. 운영 보관 기간은 프로젝트 담당자가 확정해 작업 데이터 만료 정책과 삭제 검증에 연결한다. 브라우저 추론이 불가능한 환경은 재시도 또는 미지원 안내로 종료한다. 서버 업로드로 자동 전환하면 이 계약을 충족하지 못한다.

## 4. Web ↔ WAS 공개 계약

**생성** `POST /api/v1/practice-sessions/{sessionId}/analysis-jobs`. 세션 쿠키, 허용된 Origin, `X-CSRF-Token`, UUID v4 `Idempotency-Key`, `Content-Type: application/json`을 사용한다. Web은 아래 필드만 제출한다. URL의 세션에서 WAS가 목표 콘텐츠를 복원한다.

```json
{
  "modelVersion": "olkavs-g2pk2-epoch7-v1",
  "practiceDurationMs": 1400,
  "utteranceDurationMs": 700,
  "observations": [
    {"phoneId": 8,  "startMs": 100, "endMs": 180, "confidence": 0.91},
    {"phoneId": 19, "startMs": 180, "endMs": 360, "confidence": 0.91},
    {"phoneId": 41, "startMs": 360, "endMs": 480, "confidence": 0.91}
  ]
}
```

버전별 음소 순서를 서버가 관리한다. 정수 ID 1~46만 허용하고 0은 CTC blank로 전송 대상에서 제외한다. 시간은 발화 시작 기준 밀리초이며 `0 ≤ start < end ≤ utteranceDurationMs ≤ practiceDurationMs`와 시간순·비중첩을 확인한다. 신뢰도는 유한한 0~1 인식값이다. 실험에서는 연습 최대 20초, 배열 1,024개, 관측 요청 최대 128 KiB를 적용한다. 빈 배열은 인식 없음으로 처리한다. 등록되지 않은 모델·필드·중첩 객체·미디어 본문을 거절한다.

생성 성공은 `202 {"jobId":"…","status":"queued"}`와 조회용 `Location`이다. 같은 사용자·세션·키·요청 내용은 동일 작업으로 연결한다. 같은 키에 다른 본문은 409다. WAS가 정규화된 요청 해시와 유일 키로 동시 재시도도 처리한다.

**조회** `GET /api/v1/practice-sessions/{sessionId}/analysis-jobs/{jobId}`. 소유자만 조회한다. 상태는 `queued | processing | succeeded | failed | canceled`다. 성공 시 `attemptId`, `assessment`, 기존 표시용 `analysisSummary`를 반환한다. 실패에는 일정한 오류 코드와 재시도 가능 여부를 포함한다. 화면 이동 후 재조회해도 동일한 결과를 돌려준다.

**취소** `POST /api/v1/practice-sessions/{sessionId}/analysis-jobs/{jobId}/cancel`. queued/processing에서 취소하면 200과 canceled, 재취소도 같은 결과다. 결과 저장이 먼저 확정되면 `409 JOB_ALREADY_FINALIZED`다. 접수 전 취소는 Web 내부에서 끝낸다. WAS는 종결 상태와 시도 저장을 한 트랜잭션으로 확정하고, 완료·실패·취소가 경합해도 시도·통계를 최대 한 번만 기록한다. 취소된 작업의 지연 콜백은 폐기한다. 분석 실패 시 기존 시도의 `analysisStatus=failed`, `analysisSummary=null`을 유지한다.

## 5. AI 결과를 화면에 연결하는 방법

- WAS에 등록된 콘텐츠 revision, 모델·vocabulary·라벨 버전을 비교 결과와 함께 고정한다. 사용자 입력 텍스트와 클라이언트가 주장한 정답·점수는 판정에 쓰지 않는다. 문장 정규화와 묵음 초성 제거 후, 동일 어절의 허용 발음을 예측열과 비교한다. 선택한 대안의 음소 ID로 원문 위치를 다시 계산한다.
- 원본 정렬에는 일치·대치·생략·삽입과 원본 PER를 유지한다. 한 어절에서 삽입을 빼면 나머지 음소가 순서대로 일치할 때 그 삽입을 학습자 화면에서 숨긴다. 다른 어절의 대치·생략은 표시한다. 어절 소속이 애매한 삽입은 인접 어절을 확인한다. 이는 서비스 표시 정책이며 복수 표준 발음 사전에 추가할 근거로 쓰지 않는다.
- WAS의 `assessment.decision`은 `close_to_target`, `practice_recommended`, `difficult_to_assess` 중 하나다. 낮은 신뢰도·정렬 불명·사전 해석 미확정·확정 근거 없는 불일치는 판단 어려움으로 처리한다. 신뢰도 임계값은 기기와 대상군 평가 후 버전 관리한다. 로컬 연구 화면에 표시하는 차이 후보와 운영에서 확정하는 연습 권장은 구분한다.
- `assessment.segments[]`에는 작업 안에서 안정적인 `segmentId`, 차이 유형, 목표/관측 ID, 어절과 글자 범위, `observedInterval`, `playbackInterval`, `evidenceIds`를 둔다. 범위는 NFC 원문 기준 시작 포함·끝 제외로 계약한다. 숫자·영문이 확장되면 원문↔정규화 범위를 함께 전달한다. 예측에 대응 구간이 없는 생략은 관측 시간을 null로 두고 인접 음소로 재생 범위를 만든다. 삽입 경계에는 +를 사용한다.
- WAS는 비교 결과를 먼저 저장하고 동일 작업·세그먼트의 근거만 연결한다. `assessment.evidence[]`는 evidenceId·출처·검수/이용 상태를 보유한다. 활성 자료가 없으면 근거 부족으로 반환한다. **설명 단계에서 RAG를 다시 호출할 필요는 없다.** LLM은 이미 정해진 판정·차이와 선택된 연습 목표만 읽는다. 설명 예시는 “목표 받침 ㅁ 자리에 ㄴ이 인식됐어요. 이 부분을 [밤]으로 다시 읽어 보세요.”이다. 판단이 어려운 경우에는 교정보다 재확인을 안내한다.
- 공개 서비스의 데이터베이스 키와 브라우저의 재생 URL은 분리한다. WAS는 `playbackInterval`만 돌려주고 브라우저가 현재 발화의 Blob에 적용한다. 버퍼가 사라진 뒤 기록을 다시 여는 경우에는 텍스트 피드백만 표시한다.

## 6. 완료 순서와 인수 기준

| 순서·담당 | 구현 작업 | 완료로 인정할 증거 |
|---|---|---|
| 1 · AI | Python 기준 모델·설정·음소 순서를 고정하고 배포 가능한 시각 프런트엔드, AV 인코더, CTC 헤드를 브라우저 런타임 형식으로 변환한다. 동적 프레임 길이, 샘플링률·정규화·ROI 보간·오디오 동기·CTC 병합 규칙을 동결한다. | 동일한 테스트 입력의 Python/Web 전처리 결과, 로짓 오차, 음소열, 구간 시작·끝 차이를 보고한다. 허용 오차를 정해 통과한 모델만 서명·해시와 함께 버전 등록한다. |
| 2 · Web | 모델을 캐시하고 Web Worker에서 로컬 추론한다. 대상 브라우저별 WebGPU·WASM 지원과 메모리 사용량을 측정한다. 생성·폴링·취소와 로컬 구간 재생을 붙인다. | 모바일·데스크톱 실기기에서 캡처 종료→피드백 표시의 p50/p95, 초기 로딩, 메모리·실패율을 기록한다. 느린 기기·권한 거부·탭 종료를 포함한 네트워크 캡처에서 원본·좌표·임베딩 전송 0건. |
| 3 · WAS | OpenAPI에 위 3개 경로를 추가한다. 작업·멱등 키·콘텐츠 사본·시도 FK, 내부 인증·타임아웃·재시도, 소유권과 세션 상태를 구현한다. | 합성 요청 왕복, 타인 세션 403/404, CSRF/Origin 실패, 중복 생성, 키 충돌, 취소-완료 경합, 실패 재전달에서 시도 수·통계를 검사한다. |
| 4 · AI/RAG | 로컬 비교기를 콘텐츠 사본 기반 내부 어댑터로 이동한다. 구간별 관측·재생 시간을 매핑하고 검토된 근거만 반환한다. 누락·낮은 신뢰도·근거 부족과 시스템 장애를 구분한다. | [맛있다] 허용 변이, 초성/종성 ㅇ, ‘모델이’의 ㄹ 중복, 다른 어절 대치, 어절 경계 삽입, 무음·빈 관측, 숫자/TV의 원문 강조 위치에 대한 회귀 결과와 근거 미등록 시 응답을 확인한다. |
| 5 · 통합 | 고정 콘텐츠 하나로 Web→WAS→AI→RAG→WAS→Web를 연결하고 피드백을 실제 기기에서 재생한다. 장애 시 응답과 데이터 정리까지 추적한다. | 시험 작업 하나의 익명 추적 ID로 생성·비교·근거·종결 상태를 연결한다. 운영 로그에 요청 본문이나 원본 미디어가 없고 종료·취소 후 임시 데이터가 제거되는지 확인한다. |

이 브랜치의 `POST /api/compare-observations`는 위 3·4단계의 입력과 비교를 독립 시험하는 루프백 전용 동기 경로다. 목표는 서버에 고정된 ‘밤’이고 반환값은 연구용 `reference/prediction/comparison/sentence_feedback`이다. 운영 URL, 로그인, 큐, 실제 업무 DB 또는 최종 임상 판정 기능을 제공하는 것으로 간주하지 않는다. 팀 통합 시 WAS가 콘텐츠 선택과 종결 권한을 소유하며 이 실험 HTTP 서버를 외부에 배포하지 않는다.
