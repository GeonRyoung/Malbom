# MalBom-rag

청각장애인 발음 교정 서비스(MalBom)에서 **음성 판단 결과를 설명하는 RAG의 자료 구축** 작업 저장소입니다. 파이프라인의 ③ "RAG 내부 — 자료 구축과 실행 시 검색"에 해당합니다.

> **비공개 저장소입니다.** 자료 대부분의 이용조건이 아직 기관 확인 전이라 공개하면 안 됩니다. 공개 전 점검은 아래 "공개 전에" 절을 따릅니다.

## 원칙

- RAG는 판정을 바꾸지 않고, 설명할 **근거만** 제공한다. 근거가 없으면 "근거 부족"을 돌려준다.
- 규범 설명은 `rule_id`로 조회하고, 연습법은 하이브리드 검색한다.
- 이용조건이 확정되지 않은 출처(`display_policy`가 비어 있는 것)는 색인하지 않는다.
- AI가 작성한 초안은 **전문가 1인**이 승인하기 전에는 `reviewed`가 될 수 없다(2026-11-17 팀 결정, [metadata-schema.md](docs/metadata-schema.md) 3.1-1).

## 현재 상태

| 항목 | 상태 |
|---|---|
| 표준 발음법 조문 → 규칙 대응표 | 완료. 30개 항, 규칙 ID 69개, 원문 예시 418개 전수 대조 |
| 표준 발음법 청크 | 30개 생성. 적용 환경(`data/rules/`)은 전문가 검수 전 |
| 특수교육 교육과정 고시 청크 | 11개 생성 (성취기준 7, 교수·학습 유의점 4). 발췌는 원본 PDF 텍스트와 글자 단위로 대조 |
| 샘터 지도서 | 4종 확인·등록. **사회통합프로그램 기초편(제4유형)은 쓰지 않기로 결정(제외)**, 유아 5·6수준과 초등 1은 **2026-11-20 국립국어원 회신 기준으로 제1유형 + AI학습 유형, 내부 참고·인용·바꿔 쓰기 가능(출처 표시 필수)**(청크화 전). 초등 1은 회신 문면에 유형이 따로 적혀 있지 않아 팀 판단으로 같은 조건을 적용 |
| 이용조건 제한 자료 | **팀 결정(2026-11-14): 쓰지 않음.** 샘터 사회통합프로그램 지도서, 국립특수교육원 자료는 `data/sources.json`에 `status: excluded`로 표시 |
| 조음 설명·연습법 | 계획 109개(음소 설명 46, 구별 31, 생략 9, 삽입 3, 연습 20), 시범 초안 6개 (5개는 `reviewed`: 2026-11-28 R01(slp) 감수 통과를 전달받아 반영, 세부 의견 기록은 없음. 받침 ㄱ·ㄷ·ㅂ 생략 `art-del-coda-stop`은 같은 날 작성한 `draft`로 감수 전) |
| 이용조건 기관 확인 | 샘터 지도서 문의(4.1)는 발송해 **회신 받음(2026-11-20)**. 어문 규범(4.2)·교육과정 고시(4.3)는 발송 기록 없음 |
| 감수자 섭외 | 계획 완료, 미착수 |
| 평가용 질의셋 | 합성 842개 생성 (실제 질의·전문가 라벨은 없음) |
| 데이터 점검 | `python scripts/check_all.py` — 통과 23 / 경고 14 / 실패 0. **색인 가능 청크 0개** (아래 "데이터 출처와 검증") |
| 아이 눈높이 페르소나 | 시험용 v0.1 ([docs/persona-design.md](docs/persona-design.md)). 프롬프트·시험 질의 8개·점검 스크립트 완료, **실제 모델로는 돌려 보지 않음.** 어린이 이해도는 확인 못 함 |
| 음성 판단 모델 연동 | v0.3 초안 ([docs/integration-design.md](docs/integration-design.md)), 파이프라인 그림 기준. 판정은 ④ 판정 로직(코드), 설명은 LLM. **Malbom-ai 출력 샘플 5건으로 필드를 확인함(2026-11-22)**; 삽입 이벤트 형식은 미확인. 전달 방식(4필드 직접 전달 / `rule_ids`), 판정 로직 담당이 미정 |
| 단계별 출시안 | 초안 완료 ([docs/release-plan.md](docs/release-plan.md)). 팀 결정 9건 대기. 변경 금지 자료(`verbatim_only`)는 LLM 입력에서 제외하고 원문 카드로만 사용 |
| 단계별 켜기·끄기 목록 | 구현 (`data/release/enabled.json`, `scripts/release_tools.py`). **`internal-test`에 청크 38개(표준 발음법 27, 교육과정 11)를 켬(2026-11-26, 전문가 검수 없이 진행하기로 한 팀 결정, 위험 감수 기록 포함). 제1~3항(총칙·자음·모음 목록)은 "ㄴ은 한국어의 자음이다" 같은 근거만 만들어 2026-11-28에 뺌 — 목록·정의만 있는 청크는 점검이 켜지 못하게 막음. 조음 항목 5개(`reviewed`, R01 감수 통과)도 2026-11-28에 `internal-test`에 켬 — 감수자 기여분 저작권 합의 전이라 `own-artic` 위험 감수 기록을 남김. `stage-1`·`stage-2`(공개)는 비어 있음** |
| 검색·색인 모듈 | **일부 구현:** 규칙 ID 직접 조회(경로 A)로 근거 묶음 만들기 (`scripts/evidence.py`). AI 작성 필드와 `verbatim_only` 청크가 LLM 근거에 들어가지 않도록 강제하고, 켜지지 않은 청크는 돌려주지 않음. **미구현:** 하이브리드 검색(경로 B)·재정렬, 예외·충돌 판단, 설명 응답 검사, 설명 LLM 호출 |

## 데이터 출처와 검증

이 저장소의 데이터가 **어디서 왔고, 무엇이 자동으로 검증되며, 무엇이 아직 사람의 확인을 기다리는지**를 파일별로 정리한 것입니다.

### 한 번에 점검하기

```bash
python scripts/check_all.py
```

9개 묶음을 점검합니다. 실패가 있으면 종료 코드 1을 돌려줍니다. 점검은 파일을 바꾸지 않습니다(다시 생성해 비교한 뒤 원래 파일로 되돌림).

| 묶음 | 점검 내용 |
|---|---|
| 1 원문 | 원문 파일의 SHA-256이 `data/sources.json`에 등록된 값과 같은가. 원본 PDF는 파일이 있을 때만 확인 |
| 2 대응표 | `docs/spr-mapping.md`가 원문과 일치하는가 (`verify_spr_mapping.py`). 교육과정 고시 발췌가 원본 PDF 텍스트와 글자 단위로 일치하는가 (`verify_ncic_excerpts.py`, 원본 텍스트가 있을 때) |
| 3 재현성 | 청크·조음 계획표·평가 질의를 다시 생성하면 저장된 파일과 같은가 |
| 4 청크 | `chunk_id`·`rule_id` 중복, 출처·부모(장) 연결, 본문이 해당 항으로 시작하는지 |
| 5 조음 항목 | 항목이 계획표·표준 발음법 청크와 맞는가, 감수 없이 `reviewed`가 되지 않았는가 |
| 6 출처 | 출처 레지스트리의 필수 항목이 채워져 있는가 |
| 7 색인 가능 | 이용조건이 확정되고 감수를 통과한 청크가 몇 개인가 |
| 8 출시 목록 | `data/release/enabled.json`에 켜진 항목이 단계 진입 조건(감수·이용조건·제외 여부)을 만족하는가. 목록·정의만 있는 청크(제1~3항)는 켤 수 없음. 점검 규칙 자체 시험 27건 포함 (`release_tools.py`) |
| 9 근거 묶음 | 규칙 ID로 만든 근거 묶음이 필드 규칙·출처 정책 규칙·켜기 목록을 지키는가. 규칙을 일부러 어겨 보는 자체 시험 25건 포함 (`evidence.py`) |

**점검이 실제로 문제를 잡는지 시험했습니다.** 임시 복사본에 원문 한 글자 변조, 청크의 출처 id 변조, 조음 항목의 연습 낱말 변조를 넣었더니 실패 5건이 나왔고 종료 코드가 1이었습니다.

**마지막 점검 결과 (2026-11-17): 통과 23, 경고 14, 실패 0.** (경고 14개 중 아래 표는 같은 종류를 묶어 설명합니다.) 경고는 오류가 아니라 "아직 채워지지 않았거나 사람의 확인이 필요한 것"입니다.

| 경고 | 뜻 |
|---|---|
| 예시가 없는 청크 5개 | 제1~4항, 제8항. 원문에 발음 예시가 실려 있지 않음 |
| 적용 조건이 없는 청크 5개 | 제1~3항(총칙·목록), 제6·7항(음의 길이). 음소 환경으로 표현할 수 없음 |
| (해소) 감수를 통과한 조음 항목 | 5개가 모두 `reviewed` (2026-11-28, R01). `internal-test`에만 켬(공개 단계는 닫힘) |
| 출처 3건의 `display_policy` 등이 비어 있음 | 이용조건 기관 확인 전 (표준 발음법, 교육과정 고시, 자체 조음 자료). 샘터 유아 5·6수준과 초등 1은 2026-11-20 회신으로 채움 |
| **색인에 넣을 수 있는 청크 합계 0개** | 위 두 조건(이용조건 확정, 감수 통과)이 모두 풀려야 색인 가능 |
| `own-artic`의 해시 미등록 | 계속 갱신되는 계획표라 의도한 것 |

### 파일별 출처와 검증 현황

| 파일 | 내용 | 출처 | 만든 방법 | 자동으로 검증하는 것 | 검증하지 못하는 것·상태 |
|---|---|---|---|---|---|
| `data/source/nikl-spr-2017-13.txt` | 표준 발음법 조문 30개 항 (해설 제외) | 국립국어원 「한국어 어문 규범」누리집(`korean.go.kr/kornorms`), 표준어 규정 제2부, 문화체육관광부 고시 제2017-13호 (2017-03-28 시행) | 누리집 화면 텍스트를 추출해 항 단위로 분리 (2026-11-12) | SHA-256 일치, 30개 항이 모두 있는지 | **누리집 화면 텍스트이며, 고시 원본(PDF 등)과는 대조하지 않았다.** 이용조건 기관 확인 전 |
| `docs/spr-mapping.md` | 항별 규칙 ID 대응표 (규칙 69개) | 위 원문. 현상 태그·`requires`·요약은 AI가 분류 | AI 보조 작성 | 표의 예시 418개가 원문에 글자 그대로 있는지, 원문 예시가 빠짐없이 표에 있는지, 예시가 본문·다만·붙임 중 맞는 규칙에 배정됐는지, 태그 역색인이 맞는지 | 분류(현상 태그·`requires`·요약)는 원문에 없는 해석이며 **전문가 검수 전** |
| `data/rules/nikl-spr-conditions.json` | 규칙별 적용 환경 (조건 75개) | 원문 조문을 읽고 AI가 작성 | AI 작성 | 조건이 원문 예시 418개와 어긋나지 않는지 | 조건이 규칙의 범위를 정확히 담았는지는 확인 못 함. **전문가 검수 전** |
| `data/chunks/nikl-spr.jsonl` (30), `nikl-spr.parents.jsonl` (7) | 표준 발음법 청크, 장(章) | 위 세 파일 | `build_spr_chunks.py`로 생성 | 재생성 결과 동일, `chunk_id`·`rule_id` 중복 없음, 출처·부모 연결, 본문이 해당 항으로 시작, 규칙 합 69·예시 합 418 | 전부 `draft`. 이용조건 미확정이라 **색인 대상 아님** |
| `data/source/ncic-spec-ed-2022-excerpts.json` | 특수교육 교육과정 [별책2]의 발음·말하기 관련 성취기준 7개와 교수·학습 유의점 4개의 원문 발췌 (구간 16개) | 국가교육과정정보센터(`ncic.re.kr`) 원문 및 해설서, 교육부 고시 제2022-34호 [별책 2] (국가교육위원회 고시 제2026-2호 일부개정 포함) | PDF에서 추출한 텍스트를 발췌. 줄바꿈 때문에 생긴 공백 오류만 바로잡음 | `verify_ncic_excerpts.py`: 각 구간이 해당 쪽에 글자 그대로 있는지, 성취기준 문장이 `[코드]` 바로 뒤에 이어지는지, 해설이 `[코드] 이 성취기준은 …`으로 시작하는지. 일부러 변조한 발췌 3건을 모두 잡음 | **원본 텍스트는 저장소에 없어 로컬에서 만들어야 대조된다(아래 "원본 자료 받기"). `topics`는 프로젝트가 붙인 태그.** 이용조건 기관 확인 전 |
| `data/chunks/ncic-spec-ed-2022.jsonl` (11) | 교육과정 청크 (성취기준 7, 유의점 4) | 위 발췌 | `build_curriculum_chunks.py`로 생성. 본문은 발췌를 그대로 이어 붙임 | 재생성 결과 동일, 본문·쪽 번호 존재 | 전부 `draft`. 이용조건 미확정이라 **색인 대상 아님** |
| `data/sources.json` | 출처 레지스트리 8건 (제외 결정 2건 포함) | 각 기관 누리집의 저작권 정책 페이지 (2026-11-13 확인) | 직접 조사 | 원문·원본의 해시 일치, 필수 항목 채움 여부 | 이용조건 해석은 법률 자문이 아니다. `display_policy`가 대부분 비어 있음 |
| `data/articulation/plan.csv` | 조음 자료 작성 계획 109개 | 자질표(`docs/metadata-schema.md` 5.2·5.3)와 표준 발음법 청크 | `plan_articulation.py`로 생성 | 재생성 결과 동일, `id` 중복 없음 | 우선순위는 **규범 쪽 빈도**이지 실제 오류 빈도가 아니다 |
| `data/articulation/entries/*.json` (6) | 조음 항목 시범 초안 | 자질표, 표준 발음법 원문 예시, 샘터 기초편 지도서 14쪽(근거로 인용 1건) | AI 보조 작성 | 계획표와 일치, 연습 낱말 17개가 원문 예시와 같은지, 구별 종류가 자질표 계산과 같은지, 감수 없이 `reviewed`가 되지 않았는지 | **단서의 효과와 최소대립쌍 낱말 10개의 사전 확인은 별도로 확인하지 않음.** 5개는 감수자 1명(R01, slp)이 통과해 `reviewed`이지만 감수 세부 의견은 기록돼 있지 않음. `art-del-coda-stop`은 `draft`이고 `internal-test`에 켜지 않음 |
| `data/articulation/entry.template.json`, `reviewers.template.csv` | 양식 | 프로젝트 작성 | — | — | 개인정보 없음 (감수자 이름·연락처는 저장소에 넣지 않는다) |
| `data/eval/queries.jsonl` | 검색 평가용 합성 질의 842개 | 청크·계획표에서 구조적으로 생성 | `build_eval_queries.py` | 재생성 결과 동일, 정답 청크에 예시가 있는지, `query_id` 중복 없음 | **합성이며 청크와 같은 원문에서 만들어 정답이 쉽다.** ②의 실제 출력이 아님. [docs/eval-design.md](docs/eval-design.md) 6장 |
| `docs/*.md` | 설계·조사 문서 | 각 기관 누리집 조사(2026-11-13), 내려받은 원본 PDF | 직접 작성 | `spr-mapping.md`와 `pilot-review-sheet.md`는 스크립트로 검증·생성. 나머지는 사람이 검토 | 이용조건 해석은 법률 자문이 아님 |

### 색인 가능 여부

지금 색인에 넣을 수 있는 자료는 **0건**입니다.

| 출처 | 청크·항목 | 상태 | 풀리는 조건 |
|---|---|---|---|
| 표준 발음법 (`nikl-spr`) | 30 | 모두 `draft`, 이용조건 미확정 | 국립국어원 답변 → `display_policy` 확정, 적용 환경 전문가 검수 |
| 조음 자체 자료 (`own-artic`) | 5 | 모두 `reviewed` (R01 승인 2026-11-28) | 감수자 기여분 저작권 합의, 이용조건 확정(공개 단계). 내부 시험에 켤지는 팀 결정 |
| 특수교육 교육과정 고시 (`ncic-spec-ed-2022`) | 11 | 모두 `draft`, 이용조건 미확정 | 한국교육과정평가원 답변 → `display_policy` 확정 |
| 샘터 사회통합프로그램 기초편 지도서 (`kcenter-kiip-basic`) | 0 | **제외 결정.** 제4유형(변경 금지), 성인 대상 | 해당 없음 (쓰지 않음) |
| 국립특수교육원 시안 (`nise-2022-korean-hearing-draft`) | 0 | **제외 결정.** 이용조건 불확실, 같은 성취기준을 공식 고시에서 발췌해 대체 | 해당 없음 (쓰지 않음) |
| 샘터 유아 5·6수준 지도서 (`kcenter-infant-level5/6`) | 0 (청크화 전) | **이용조건 확정(2026-11-20 회신): 제1유형 + AI학습 유형, `verbatim`.** 동일·유사 산출물 점검과 출처 표시가 켜는 조건(G1-8). 기관이 부른 자료 이름과 같은 파일인지 팀 확인 필요 | 청크화·감수, G1-8 점검 장치 |
| 샘터 초등 1 지도서 (`kcenter-elem-korean1`) | 0 (청크화 전) | **`verbatim` 기록(2026-11-20).** 상세 화면 제1유형 + 문의 대상 포함 + 팀 판단. 회신 문면에 이 지도서의 유형은 따로 없음. 쪽 이미지를 사람이 옮겨야 함 | 발음 표 옮기기·감수, G1-8 |

### 알려진 한계

- 표준 발음법 조문은 **누리집 화면 텍스트**이고 고시 원본과 독립적으로 대조하지 않았다. 대응표 검증은 이 텍스트를 기준으로 한다.
- **적용 환경과 조음 설명은 사람(전문가)이 확인하지 않았다.** 자동 검증은 "원문 예시와 어긋나지 않는가"까지만 본다.
- 평가 질의는 합성이라 높은 점수가 실제 성능을 뜻하지 않는다.
- 이용조건의 해석은 법률 자문이 아니다. 기관 답변으로 확정한다 ([docs/license-inquiry.md](docs/license-inquiry.md)).

## 구조

자료(데이터 파일)가 무엇이고 어디서 왔으며 지금 써도 되는 상태인지는 [docs/data-catalog.md](docs/data-catalog.md)에 한곳으로 정리했습니다.

```
docs/
  data-catalog.md          자료 안내: 파일별 내용·출처·개수·검수/이용조건 상태
  metadata-schema.md       청크 스키마, 태그 체계, 질의·출력 형식
  spr-mapping.md           표준 발음법 항별 규칙 ID 대응표
  source-survey.md         출처별 이용조건과 후보 자료 조사
  articulation-design.md   조음 자료(자체 작성) 설계와 감수 절차
  eval-design.md           검색 평가 설계와 합성 질의셋의 한계
  release-plan.md          단계별 출시안 (검토 없이 가능한 범위와 항목별 켜기 기준)
  reviewer-recruitment.md  감수자 섭외 계획
  license-inquiry.md       기관 이용조건 확인 문의 계획·초안
  pilot-review-sheet.md    시범 6개 항목의 감수자용 시트 (자동 생성)
  persona-design.md        아이 눈높이 설명 페르소나(말봄 도우미) 시험 설계와 한계
  integration-design.md    음성 판단 모델(Malbom-ai)과 RAG·설명 LLM 연동 설계 (역할 분담, 인터페이스)
  source-candidates.md     부족한 자료를 보충할 후보 출처 조사표 (이용조건 확인 상태, 다음 행동)
  phonology-review-brief.md  국어음운론 전문가 검수 요청서 (검수 범위, 자료, 읽는 법)
  phonology-review-brief-1st.md  같은 전문가께 먼저 보내는 짧은 1차 요청서 (허용 발음·ㅐ/ㅔ 방침만)
  review-package.md          검수 자료 분량과 줄인 검수 순서(1차·2차·3차)
data/
  source/                  표준 발음법 조문 (해설 제외), 교육과정 고시 발췌
  rules/                   규칙별 적용 환경, Malbom-ai 음소 기호 대응표(malbom-phone-map.json)
  chunks/                  생성된 청크 (jsonl)
  articulation/            조음 자료 계획·양식·시범 항목
  eval/                    검색 평가용 합성 질의셋 (queries.jsonl)
  persona/                 페르소나 시스템 프롬프트, 시험 질의 8개, 점검 시험용 응답 예시, 생성된 프롬프트
  release/enabled.json     단계별로 켠 청크·항목 목록 (이 파일에 없는 것은 색인하지 않음). 지금은 비어 있음
  sources.json             출처 레지스트리 (이용조건, 해시)
scripts/
  verify_spr_mapping.py    대응표를 원문과 대조
  build_spr_chunks.py      표준 발음법 청크 생성
  plan_articulation.py     조음 자료 작성 계획표 생성
  articulation_tools.py    조음 항목 검증, 감수자용 시트 생성
  build_eval_queries.py    평가용 합성 질의셋 생성
  build_curriculum_chunks.py  교육과정 고시 청크 생성
  verify_ncic_excerpts.py  고시 발췌를 원본 PDF 텍스트와 글자 단위로 대조
  check_all.py             데이터베이스 통합 점검 (원문 해시, 대응표, 재현성, 청크, 조음 항목, 출처, 색인 가능 여부, 출시 목록)
  release_tools.py         출시 단계별 켜기·끄기 목록 점검과 점검 규칙 자체 시험 (check, selftest)
  evidence.py              규칙 ID 직접 조회로 근거 묶음 만들기. 필드 규칙·출처 정책 규칙 강제와 자체 시험 (bundle, selftest)
  persona_tools.py         페르소나 프롬프트 생성, 응답 점검, 점검 규칙 자체 시험
  export_inquiries.py      기관 문의문과 국어음운론 검수 요청서를 붙여 넣기용으로 내보냄. 이름·연락처는 outbox/contact.json 에서 채움 (outbox/, git 제외)
  export_phonology_review.py  국어음운론 검수용 시트(규칙·자질표·질문·시범 항목, 1차 묶음)를 CSV로 내보냄 (outbox/, git 제외)
  malbom_adapter.py        Malbom-ai 음소 인식 출력(4필드)을 RAG 질의 객체로 변환·점검하고 evidence.py 에 이어 근거 묶음을 만듦 (convert, bundle, selftest)
```

## 실행

파이썬 3.11, 외부 패키지 없음.

```bash
python scripts/check_all.py               # 전체 점검 (먼저 이것부터)
python scripts/release_tools.py selftest  # 출시 목록 점검 규칙 자체 시험
python scripts/evidence.py selftest       # 근거 묶음 규칙 자체 시험
python scripts/evidence.py bundle --stage internal-test --rule SPR-17   # 켜진 목록으로 근거 묶음 만들기
python scripts/verify_spr_mapping.py      # 대응표 ↔ 원문 전수 대조
python scripts/build_spr_chunks.py        # 표준 발음법 청크 생성
python scripts/build_curriculum_chunks.py # 교육과정 고시 청크 생성
python scripts/verify_ncic_excerpts.py    # 고시 발췌 ↔ 원본 PDF 텍스트 대조 (원본 텍스트가 있을 때)
python scripts/plan_articulation.py       # 조음 자료 계획표
python scripts/articulation_tools.py validate   # 조음 항목 검증
python scripts/articulation_tools.py sheet      # 감수자용 시트 생성
python scripts/build_eval_queries.py            # 평가용 합성 질의셋 생성
python scripts/persona_tools.py selftest        # 페르소나 응답 점검 규칙 시험
python scripts/persona_tools.py build --test-only   # 시험용 프롬프트 생성 (내부 시험 전용)
```

위 스크립트는 `data/raw/`나 `data/extracted/` 없이 동작합니다.

## 원본 자료 받기

원본 PDF와 추출 텍스트는 재배포 문제로 저장소에 없습니다(`.gitignore`). 필요하면 직접 받아 `data/raw/`에 넣고 해시로 확인합니다. 이용조건은 [docs/source-survey.md](docs/source-survey.md)를 먼저 읽습니다.

| 자료 | 출처 | 파일 | SHA-256 |
|---|---|---|---|
| 특수교육 교육과정 [별책2] (국가교육위원회 고시 제2026-2호 일부개정 포함) | 국가교육과정정보센터(`ncic.re.kr`) 원문 및 해설서, 로그인 불필요. `https://ncic.re.kr/inv/org/download.do?year=2026&seq=10004196&orgType=ogi4` | `data/raw/ncic/ncic-2022-special-ed-byeolchaek2-2026-2.pdf` (6,911,540 B) | `fd8a7f3dec9441a73129e3ecc576888dd7395ac6ef540cd7a93fb7ff5e91cfac` |
| 사회통합프로그램 한국어와 한국문화 기초편 교사용 지도서 | 한국어교수학습샘터(`klp.korean.go.kr`), **로그인 필요**. 상세 화면 `…/settler/view.do?organizationSeq=4392` | `data/raw/kcenter/kcenter-kiip-basic-teacher-guide.pdf` (11,435,262 B) | `2d61459e54ccca292ef0c2d1314db34069e5225e892d79e48053cd002a391cef` |
| 다문화가정 유아를 위한 한국어 방문 학습 자료 5수준 교사용 지도서 | 한국어교수학습샘터, **로그인 필요**. `…/infant/view.do?organizationSeq=423` | `data/raw/kcenter/kcenter-infant-level5-teacher-guide.pdf` (1,173,665 B) | `8e9a4cdda3911382237efdd9e794f73e7275c82a55621dd603954237773f1da5` |
| 같은 자료 6수준 교사용 지도서 | 같은 곳. `…/infant/view.do?organizationSeq=424` | `data/raw/kcenter/kcenter-infant-level6-teacher-guide.pdf` (1,333,648 B) | `9a3c03adb09de18766f92908c1244b92e370dfca9df48f54623337492d90f173` |
| 초등학생을 위한 표준 한국어 1 교사용 지도서 | 같은 곳. `…/student/view.do?organizationSeq=4445` | `data/raw/kcenter/kcenter-elem-korean1-teacher-guide.pdf` (17,563,849 B) | `58ea344d7256031147a8ba032fa2926be6ccbb888e259fb51f4eb76b6c0583ca` |
| 2022 개정 … 국어과(청각장애) 시안 개발 연구 | 국립특수교육원(`nise.go.kr`) 교육과정 보고서 게시판 | `data/raw/nise/nise-2022-korean-hearing-draft.pdf` (2,883,965 B) | `0dd905ef8078863a6d801e50f25173fc162520bb8e25240b6c2ff2ea4a69333a` |

- 국립특수교육원 시안은 같은 성취기준이 공식 고시에 있어 **사용하지 않습니다.** 공공누리 표시도 없습니다.
- 고시 발췌를 원본과 대조하려면 PDF에서 텍스트를 뽑아 둡니다(`poppler`의 `pdftotext`가 필요). 이 파일은 `.gitignore` 대상이라 저장소에 올라가지 않습니다.

  ```bash
  mkdir -p data/extracted/ncic
  pdftotext -enc UTF-8 data/raw/ncic/ncic-2022-special-ed-byeolchaek2-2026-2.pdf data/extracted/ncic/byeolchaek2.txt
  python scripts/verify_ncic_excerpts.py
  ```
- 표준 발음법 조문은 국립국어원 「한국어 어문 규범」누리집에서 해설 없이 추출한 것이 `data/source/`에 있습니다.

## 이용조건 주의

- 이 저장소의 데이터에는 **비상업적 이용만 허용되거나 변경이 금지된 자료**(공공누리 제2·4유형)에서 나온 것이 있습니다. 저장소 전체에 하나의 오픈소스 라이선스를 붙이지 않습니다. 코드와 데이터의 라이선스는 따로 정합니다.
- 서비스는 **비영리**를 전제로 합니다. 유료화·광고·후원 등 영리 요소가 생기면 이용조건을 다시 확인해야 합니다.
- 출처별 조건은 `data/sources.json`과 `docs/source-survey.md`에 있습니다. 해석은 법률 자문이 아니며 기관 답변으로 확정합니다.

## 공개 전에

1. 기관 확인 답변을 받아 `data/sources.json`의 `display_policy`, `commercial_use`를 채운다.
2. 감수자 기여분의 저작권 합의를 마친다.
3. `data/articulation/`의 AI 초안이 감수를 거쳤는지 확인한다. 감수 전 항목은 공개하지 않는다.
4. 커밋 기록에 원본 PDF나 개인정보가 없는지 확인한다.
5. 코드와 데이터의 라이선스를 따로 정하고 출처 표시를 README에 넣는다.
