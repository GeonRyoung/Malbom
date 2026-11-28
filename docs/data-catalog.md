# 자료 안내 (데이터 카탈로그)

이 저장소에 들어 있는 **자료(데이터 파일)가 무엇이고, 어디서 왔고, 누가 어떻게 만들었고, 지금 써도 되는 상태인지**를 한곳에 정리한 문서입니다. 파일 형식의 정의는 [metadata-schema.md](metadata-schema.md), 전체 현황과 점검 결과는 [README.md](../README.md)가 기준이며, 어긋나면 그쪽이 맞습니다.

> 기준일: 2026-11-28 (저장소 `main` 기준). 개수는 이 날짜의 파일에서 직접 센 값입니다.
> 이 저장소는 **비공개**이고, 자료 대부분은 이용조건이 기관 확인 전이거나 전문가 검수 전입니다. 공개·배포·재학습에 쓰지 않습니다.

---

## 1. 한눈에 보기

자료는 두 곳에 나뉘어 있습니다.

| 위치 | 성격 | 누가 읽나 |
|---|---|---|
| `data/` | RAG의 **원자료와 청크**: 원문, 규칙 대응, 청크, 조음 자료, 평가 질의, 페르소나, 출시 목록 | `scripts/`의 생성·점검 스크립트 |
| `coach/src/malbom_coach_evidence/data/` | **보호자 코치용 근거 자료**: 청크에서 뽑은 설명 단위·인용문·연습 문구. 설치 가능한 패키지(`malbom-coach-evidence`)에 함께 들어감 | WAS(서비스 서버)가 패키지로 불러 씀 |
| `tests/fixtures/coach/` | 코치 패키지 시험용 **합성** 자료 | `tests/test_coach_*.py` |

### 자료 종류별 요약

| 자료 | 위치 | 개수 | 출처 | 상태 |
|---|---|---|---|---|
| 표준 발음법 조문 | `data/source/nikl-spr-2017-13.txt` | 30개 항 | 국립국어원 어문 규범 누리집 | 이용조건 기관 확인 전 |
| 표준 발음법 규칙 대응표 | `docs/spr-mapping.md` | 규칙 69, 예시 418 | 위 조문 + AI 분류 | 원문과 자동 대조 완료, 분류는 전문가 검수 전 |
| 규칙별 적용 환경 | `data/rules/nikl-spr-conditions.json` | 규칙 57 + 조건 없음 12 | AI 작성 | 전문가 검수 전 |
| Malbom-ai 음소 기호 대응 | `data/rules/malbom-phone-map.json` | 음소 47 | Malbom-ai 모델 설정 | 2026-11-22 샘플로 확인 |
| 표준 발음법 청크 | `data/chunks/nikl-spr.jsonl` | 30 (+ 장 7) | 위 세 자료에서 생성 | 전부 `draft` |
| 교육과정 고시 발췌 | `data/source/ncic-spec-ed-2022-excerpts.json` | 발췌 구간 16 | 국가교육과정정보센터 | 원본 PDF와 글자 단위 대조 |
| 교육과정 청크 | `data/chunks/ncic-spec-ed-2022.jsonl` | 11 | 위 발췌에서 생성 | 전부 `draft` |
| 조음 자료 계획표 | `data/articulation/plan.csv` | 109 | 자질표 + 표준 발음법 청크 | 계획 |
| 조음 항목 시범 | `data/articulation/entries/*.json` | 6 | 팀 작성(AI 보조) | 5개 `reviewed`, 1개 `draft` |
| 출처 레지스트리 | `data/sources.json` | 8 (제외 2 포함) | 각 기관 저작권 정책 조사 | 이용조건 대부분 미확정 |
| 출시 켜기·끄기 목록 | `data/release/enabled.json` | `internal-test` 43 | 팀 결정 | `stage-1`·`stage-2`는 비어 있음 |
| 검색 평가 질의 | `data/eval/queries.jsonl` | 842 | 청크·계획표에서 합성 | 실제 질의 아님 |
| 페르소나(말봄 도우미) | `data/persona/` | 프롬프트 1 + 시험 질의 8 | 팀 작성 | 시험용 v0.1 |
| 코치용 근거 자료 | `coach/.../data/` | 아래 5장 | 표준 발음법 + 팀 작성 설명 | 내부 비공개 파일럿 |

---

## 2. 먼저 알아둘 개념

### 2.1 검수 상태 `review_status`

| 값 | 뜻 |
|---|---|
| `draft` | 초안. AI가 만들었거나 사람이 아직 확인하지 않음. **색인·화면 노출 대상이 아님** |
| `reviewed` | 해당 분야 전문가 1인이 승인함. 승인자·날짜가 기록됨 |
| `rejected` | 검토에서 틀린 것으로 판정됨 |

AI가 쓴 초안은 전문가 1인의 승인 없이는 `reviewed`가 될 수 없습니다(팀 결정 2026-11-17, [metadata-schema.md](metadata-schema.md) 3.1-1).

### 2.2 표시 정책 `display_policy`

출처마다 정해지며, 화면에 원문을 보일 수 있는지·설명 LLM에 넣을 수 있는지·바꿔 쓸 수 있는지를 함께 정합니다.

| 값 | 화면에 원문 | LLM 입력 | 바꿔 쓰기 |
|---|---|---|---|
| `verbatim` | 가능(출처 표시) | 가능 | 가능 |
| `verbatim_only` | 원문 카드로만 | **금지** | 불가 |
| `paraphrase_only` | 출처만 표기 | 가능 | 가능 |
| `internal_only` | 일체 비노출 | 판단 보조에 한정 | 해당 없음 |

`display_policy`가 비어 있는 출처는 **색인하지 않습니다.**

### 2.3 출시 단계

| 단계 | 의미 | 지금 |
|---|---|---|
| `internal-test` | 비공개 내부 시험. 법적 허락이 아니라 **팀의 위험 감수 결정**. 팀원 전용, 아동·외부 노출 금지 | 43개 켜짐 |
| `stage-1`, `stage-2` | 공개 단계 | **비어 있음** |

`data/release/enabled.json`에 없는 청크·항목은 색인하지 않습니다.

### 2.4 이용조건 확정 상태 요약

| 출처 | 상태 |
|---|---|
| 표준 발음법 (`nikl-spr`) | `display_policy` 비어 있음. 기관 확인 전 |
| 교육과정 고시 (`ncic-spec-ed-2022`) | `display_policy` 비어 있음. 기관 확인 전 |
| 자체 조음 자료 (`own-artic`) | `display_policy` 비어 있음. 감수자 기여분 저작권 합의 전 |
| 샘터 유아 5·6수준, 초등 1 지도서 | **`verbatim` 확정**(2026-11-20 국립국어원 회신: 공공누리 제1유형 + AI학습 유형, 출처 표시 필수). 아직 청크화 전 |
| 샘터 사회통합프로그램 기초편, 국립특수교육원 시안 | **제외**(`status: excluded`, 2026-11-14 팀 결정). 쓰지 않음 |

---

## 3. 원자료와 청크 (`data/`)

### 3.1 `data/source/` — 원문

| 파일 | 내용 | 비고 |
|---|---|---|
| `nikl-spr-2017-13.txt` | 표준어 규정 제2부 **표준 발음법** 조문 30개 항(해설 제외). 문화체육관광부 고시 제2017-13호, 2017-03-28 시행 | 누리집 **화면 텍스트**를 추출한 것. 고시 원본(PDF 등)과는 대조하지 않음. 항 단위로 분리 |
| `ncic-spec-ed-2022-excerpts.json` | 특수교육 교육과정 [별책2]의 발음·말하기 관련 **성취기준 7개 + 교수·학습 유의점 4개**의 원문 발췌(구간 16개) | 원본 PDF 텍스트와 글자 단위로 일치하는지 점검. `topics`는 프로젝트가 붙인 태그 |

원본 PDF와 추출 텍스트는 재배포 문제로 저장소에 없습니다(`data/raw/`, `data/extracted/`는 `.gitignore`). 받는 방법과 SHA-256은 README의 "원본 자료 받기"에 있습니다.

### 3.2 `data/rules/` — 규칙과 음소

| 파일 | 내용 |
|---|---|
| `nikl-spr-conditions.json` | 규칙별 **적용 환경**(어떤 자리·앞뒤 소리·경계에서 어떤 소리로 바뀌는가). 원문에 없는 구조화 정보로, 조문을 읽고 AI가 작성. 전문가 검수 전. 형식은 metadata-schema 3.3.1 |
| `malbom-phone-map.json` | Malbom-ai(음성 판단 모델)가 내보내는 **음소 기호 47개**(CTC 빈 기호 1 + 자음 18 + 모음 21 + 받침 7)를 이 저장소 표기(`ㄱ@onset` 등)로 바꾸는 표. 예: `k0` → `ㄱ@onset`, `kf` → `ㄱ@coda`. 모델 버전이 바뀌면 다시 대조 |

### 3.3 `data/chunks/` — 청크

검색·조회의 단위입니다. 모두 스크립트로 생성하며, 다시 생성하면 저장된 파일과 같아야 합니다.

| 파일 | 개수 | 내용 |
|---|---|---|
| `nikl-spr.jsonl` | 30 | 표준 발음법 항 하나가 청크 하나. 본문·다만·붙임·예시를 한 덩어리로 묶고, 규칙 ID·현상 태그·적용 환경을 붙임. 전부 `draft` |
| `nikl-spr.parents.jsonl` | 7 | 장(章) 레코드. 청크의 `parent_id`가 가리킴 |
| `ncic-spec-ed-2022.jsonl` | 11 | 교육과정 성취기준 7(`standard`) + 유의점 4(`guideline`). 전부 `draft`. 규칙·음소 필드는 비고 `topics`·`audience` 등을 씀 |

청크 id 예: `nikl-spr:art17`(제17항), `ncic-spec-ed-2022:std-2국04-01`(성취기준 2국04-01), `ncic-spec-ed-2022:gl-p32`(PDF 32쪽 유의점).

### 3.4 `data/articulation/` — 조음 설명·연습법 (자체 작성)

`error_origin = articulation`(글자대로 읽은 것이 아니라 조음 자체가 어려운 경우)에 답하기 위해 프로젝트가 직접 쓰고 전문가가 감수하는 자료입니다.

| 파일 | 내용 |
|---|---|
| `plan.csv` | 작성 계획 109개. 종류: 음소 설명 `profile` 46, 구별 `contrast` 31, 연습 `drill` 20, 생략 `deletion` 9, 삽입 `insertion` 3. 우선순위는 규범 쪽 빈도이며 실제 오류 빈도가 아님 |
| `entries/*.json` | **시범 항목 6개** (아래 표) |
| `entry.template.json` | 항목 양식 |
| `reviewers.template.csv` | 감수자 명단 양식. 실제 이름·연락처는 저장소에 넣지 않음(`reviewers.csv`는 `.gitignore`) |

시범 항목:

| id | 종류 | 상태 |
|---|---|---|
| `art-p-tensification` | 연습 | `reviewed` (R01, 2026-11-28) |
| `art-x-manner-ㄴㄹ` | 구별 | `reviewed` |
| `art-x-nasality-coda-ㄱㅇ` | 구별 | `reviewed` |
| `art-x-phon-ㅂㅃㅍ` | 구별 | `reviewed` |
| `art-x-vowel_backness-ㅣㅡ` | 구별 | `reviewed` |
| `art-del-coda-stop` | 생략(받침 ㄱ·ㄷ·ㅂ) | **`draft`**, `internal-test`에 켜지 않음 |

주의: 5개의 감수 통과는 감수자 1명(언어재활사)의 통과 사실만 전달받은 것이고 **세부 의견 기록은 없습니다.** 단서의 효과와 최소대립쌍 낱말의 사전 확인은 따로 하지 않았습니다.

### 3.5 `data/sources.json` — 출처 레지스트리

출처 8건의 제목·발행처·유형·`authority`(충돌 시 우선순위)·판·이용조건·`display_policy`·`file_hash`를 기록합니다. 청크는 `source_id`로 이를 참조합니다. 제외 2건은 `status: excluded`와 사유가 적혀 있습니다. 이용조건 해석은 법률 자문이 아닙니다.

| `source_id` | 자료 | 상태 |
|---|---|---|
| `nikl-spr` | 표준 발음법 | 청크 30개. `display_policy` 미정 |
| `ncic-spec-ed-2022` | 특수교육 교육과정 [별책2] | 청크 11개. `display_policy` 미정 |
| `own-artic` | 자체 조음 자료 | 항목 6개. 미정 |
| `kcenter-infant-level5` / `-level6` | 샘터 유아 5·6수준 지도서 | `verbatim`. 청크화 전 |
| `kcenter-elem-korean1` | 샘터 초등학생 표준 한국어 1 지도서 | `verbatim`(팀 판단). 청크화 전. 발음 표는 사람이 옮겨야 함 |
| `kcenter-kiip-basic` | 샘터 사회통합프로그램 기초편 | **제외** |
| `nise-2022-korean-hearing-draft` | 국립특수교육원 시안 | **제외** |

### 3.6 `data/release/enabled.json` — 켜기·끄기 목록

| 단계 | 개수 | 내용 |
|---|---|---|
| `internal-test` | 43 | 표준 발음법 청크 27(제4~30항) + 교육과정 청크 11 + 조음 항목 5. 단계 결정 기록과 출처별 위험 감수 기록 포함 |
| `stage-1`, `stage-2` | 0 | 공개 단계. 비어 있음 |

- 표준 발음법 제1~3항(총칙·자음·모음 목록)은 "ㄴ은 한국어의 자음이다" 같은 근거만 만들어 2026-11-28에 뺐고, 목록·정의만 있는 청크는 점검이 켜지 못하게 막습니다.
- `art-del-coda-stop`은 `draft`라 켜지 않았습니다.
- 점검: `python scripts/release_tools.py check`

### 3.7 `data/eval/queries.jsonl` — 검색 평가 질의

합성 질의 842개(`dev` 665 / `test` 177). 종류: 규칙 `rule` 629, 조음 `artic` 162, 삽입·이상 `devins` 47, 해당 없음 `none` 4. 각 줄에 질의 객체(`target`·`observed`·`diff_type`·`error_origin`)와 정답(`gold`: 정답 청크, 규칙 ID, 예외 여부)이 있습니다.

**청크와 같은 원문에서 만들어 정답이 쉽습니다.** 높은 점수가 실제 성능을 뜻하지 않으며, 실제 질의와 전문가 라벨은 아직 없습니다. 설계는 [eval-design.md](eval-design.md).

### 3.8 `data/persona/` — 말봄 도우미(아이 눈높이 설명)

| 파일 | 내용 |
|---|---|
| `system_prompt.md` | 시스템 프롬프트 v0.1 (시험용). 어조는 교육과정 유의점(칭찬·격려)에 근거하나 문장은 프로젝트가 새로 씀 |
| `test_cases.json` | 시험 질의 8개(c01~c08) |
| `samples.json` | 응답 점검 규칙을 시험하기 위한 응답 예시 |
| `prompts/c01~c08.json` | 위 두 파일로 `persona_tools.py build --test-only`가 만든 프롬프트 (생성물) |

특수교사·치료사 검토 전이고 **실제 모델로 돌려 보지 않았습니다.** 어린이에게 내보내지 않습니다. 설계는 [persona-design.md](persona-design.md).

---

## 4. 설계·조사 문서 (`docs/`)

| 문서 | 내용 |
|---|---|
| [metadata-schema.md](metadata-schema.md) | 청크·출처·질의·근거 묶음 스키마, 태그 체계 |
| [spr-mapping.md](spr-mapping.md) | 표준 발음법 항별 규칙 ID 대응표 (스크립트로 원문과 대조) |
| [source-survey.md](source-survey.md), [source-candidates.md](source-candidates.md) | 출처별 이용조건 조사, 보충 후보 출처 |
| [license-inquiry.md](license-inquiry.md) | 기관 이용조건 확인 문의 계획·초안, 2026-11-20 회신 기록 |
| [articulation-design.md](articulation-design.md), [articulation-references.md](articulation-references.md) | 조음 자료 설계·감수 절차, 근거 논문 목록 |
| [eval-design.md](eval-design.md) | 검색 평가 설계 |
| [release-plan.md](release-plan.md) | 단계별 출시안과 항목별 켜기 기준 |
| [integration-design.md](integration-design.md) | Malbom-ai·RAG·설명 LLM 연동 설계 |
| [persona-design.md](persona-design.md) | 페르소나 시험 설계 |
| [review-scope.md](review-scope.md), [review-package.md](review-package.md), [phonology-review-brief.md](phonology-review-brief.md), [phonology-review-brief-1st.md](phonology-review-brief-1st.md), [pilot-review-sheet.md](pilot-review-sheet.md), [reviewer-recruitment.md](reviewer-recruitment.md) | 전문가 검수 범위·요청서·시트·섭외 계획 (`pilot-review-sheet.md`는 자동 생성) |
| [team-decisions.md](team-decisions.md) | 팀 결정·발송 준비 시트 |
| [coach-evidence-contract.md](coach-evidence-contract.md), [coach-practice-cues.md](coach-practice-cues.md) | 보호자 코치 근거 조회 연동 계약, 음절별 연습 문구 |

---

## 5. 보호자 코치용 자료 (`coach/src/malbom_coach_evidence/data/`)

보호자 코치 기능이 쓰는 근거 자료입니다. 위 `data/`의 청크와 **별개로** 표준 발음법 **공식 조문을 단위로 나눠** 두고, 팀이 직접 쓴 짧은 설명을 붙였습니다. 모두 `scope: internal_pilot_only`(내부 비공개 파일럿)입니다.

공통 원칙:

- 인용은 공식 조항의 **한 문장 단위**(300자 이하). 해설·더 알아보기·연혁·북한 규정·공식 예시 단어 목록·각주는 쓰지 않습니다.
- **재학습 금지, 공개 배포 금지.** 팀 작성 설명은 전문가 검수 전이며 화면에 "팀 작성 설명 · 전문가 검수 전" 라벨을 그대로 씁니다("검수 완료"로 표시하지 않음).
- 가져오기만으로는 아무 파일도 읽지 않고, `allow_internal_pilot=True`로 **명시적으로 호출할 때만** 읽습니다.
- 모델이 문장을 만들지 않습니다. 같은 요청과 같은 목록 버전이면 항상 같은 결과입니다.

| 폴더 | 파일 | 내용 |
|---|---|---|
| `pilot/` | `sources.json` | 출처 2건: 표준 발음법 제18·19항의 기관·문서·조항·URL·확인 시각·조항 SHA-256·첫 문장 |
| | `evidence.json` | 팀 작성 설명 2건(`KN-PRON-18`, `KN-PRON-19`). 문제 코드(`PILOT_NASALIZATION_18` 등)는 사전 확정 전 **임시값** |
| | `release_internal.json` | 파일럿 배포 목록(`KN-PRON-18@v1`, `KN-PRON-19@v1`). 공개 목록 `data/release/enabled.json`과 무관 |
| | `practice_cues.json` | 음절별 **고정 연습 문구** 목록 `pilot-1.0.0`: 템플릿, 근거 결속 2건, 낱말 예시 19개(검증 13 + 보류 6) |
| `real_public/` | `sources.json`, `evidence.json` | 검색 실험용. 조문 본문 일부와 팀 요약, 근거 12건(`REAL-PUBLIC-09`~`-30`) |
| `full_public/` | `sources.json` | 표준 발음법 **30개 항 전체**의 공식 조문 출처 30건 |
| | `units.json` | 30개 항을 공식 규칙 단위(본문·번호 항목·다만·붙임) **72개**로 나눈 것. 단위마다 원문 해시, 기존 청크·규칙 ID와의 대응, 검증 플래그. `official_text_only` 55 / `partial_exception` 17 |
| | `evidence.json` | 팀 작성 설명 13건(`REAL-PUBLIC-08`~`-30`). 받침 ㄱ·ㄷ·ㅂ(제8항) 설명 포함 |
| `context/` | `pronunciation.json` | 음소 정렬 결과와 철자로 발음 설명을 찾는 데 쓰는 색인: 항별 주제, 일상어 요약, 음소 환경 항목 9개, **검수 전 설명**(`unreviewed_notes`, 받침 ㄱ·ㄷ·ㅂ 생략) |

주의할 점:

- `unreviewed_notes`의 받침 ㄱ·ㄷ·ㅂ 설명은 환경 변수 `MALBOM_COACH_UNREVIEWED_NOTES=1`일 때만 쓰입니다(0.1.6).
- `real_public/`과 `full_public/`은 같은 계열의 확장 단계입니다. 근거 ID가 겹치므로 둘을 섞어 쓰지 않습니다.
- 합성 시험 자료는 `tests/fixtures/coach/`에 따로 있습니다. 실제 자료와 섞지 않습니다.
- 공식 조항과의 일치는 `python -m unittest tests.test_coach_pilot`과 `MALBOM_ONLINE_SOURCE_CHECK=1` 설정 시 온라인 재대조로 점검합니다.

패키지 사용법과 요청·응답 계약은 [coach-evidence-contract.md](coach-evidence-contract.md), 연습 문구는 [coach-practice-cues.md](coach-practice-cues.md)에 있습니다.

---

## 6. 자료를 만들고 점검하는 방법

대부분의 파일은 **손으로 고치지 않고 스크립트로 생성**하며, 다시 생성했을 때 저장된 파일과 같아야 합니다.

| 자료 | 만드는 스크립트 | 점검 |
|---|---|---|
| 표준 발음법 청크 | `scripts/build_spr_chunks.py` | `verify_spr_mapping.py`, `check_all.py` |
| 교육과정 청크 | `scripts/build_curriculum_chunks.py` | `verify_ncic_excerpts.py`(원본 PDF 텍스트가 있을 때) |
| 조음 계획표 | `scripts/plan_articulation.py` | `check_all.py` |
| 조음 항목 | 손으로 작성 | `scripts/articulation_tools.py validate` |
| 감수자용 시트 | `scripts/articulation_tools.py sheet` → `docs/pilot-review-sheet.md` | |
| 평가 질의 | `scripts/build_eval_queries.py` | `check_all.py` |
| 페르소나 프롬프트 | `scripts/persona_tools.py build --test-only` | `persona_tools.py selftest` |
| 근거 묶음 | `scripts/evidence.py bundle` | `evidence.py selftest` |
| 출시 목록 | 손으로 편집 | `scripts/release_tools.py check` |
| 코치 목록·스냅샷 | `scripts/coach_evidence.py export` | `coach_evidence.py check`, `python -m unittest discover -s tests -p "test_coach*.py"` |
| 음소 변환 | `scripts/malbom_adapter.py` | `malbom_adapter.py selftest` |

전체 점검은 다음 한 줄입니다. 파일을 바꾸지 않고(다시 생성해 비교한 뒤 원래대로 되돌림), 실패가 있으면 종료 코드 1을 돌려줍니다.

```powershell
python scripts/check_all.py
```

(README 기준 마지막 결과: 통과 23, 경고 14, 실패 0. **색인 가능 청크 0개**. 경고는 오류가 아니라 이용조건 미확정·검수 전 같은 "아직 채워지지 않은 것"입니다.)

---

## 7. 한계

- 표준 발음법 조문은 누리집 화면 텍스트이며 고시 원본과 독립적으로 대조하지 않았습니다.
- **적용 환경·조음 설명·규칙 분류(현상 태그, `requires`, 요약)는 전문가가 확인하지 않았습니다.** 자동 점검은 "원문 예시와 어긋나지 않는가"까지만 봅니다.
- 평가 질의는 합성이라 높은 점수가 실제 성능이 아닙니다.
- 이용조건 해석은 법률 자문이 아닙니다. 기관 답변으로 확정합니다.
- `internal-test`에 켜진 자료는 법적 허락이 아니라 팀의 위험 감수 결정에 따른 것이며, 팀원 전용입니다.
- 샘터 지도서 3종은 이용조건은 풀렸지만 **아직 청크로 만들지 않았습니다.**
