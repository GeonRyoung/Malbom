# MalBom-rag

청각장애인 발음 교정 서비스(MalBom)에서 **음성 판단 결과를 설명하는 RAG의 자료 구축** 작업 저장소입니다. 파이프라인의 ③ "RAG 내부 — 자료 구축과 실행 시 검색"에 해당합니다.

> **비공개 저장소입니다.** 자료 대부분의 이용조건이 아직 기관 확인 전이라 공개하면 안 됩니다. 공개 전 점검은 아래 "공개 전에" 절을 따릅니다.

## 원칙

- RAG는 판정을 바꾸지 않고, 설명할 **근거만** 제공한다. 근거가 없으면 "근거 부족"을 돌려준다.
- 규범 설명은 `rule_id`로 조회하고, 연습법은 하이브리드 검색한다.
- 이용조건이 확정되지 않은 출처(`display_policy`가 비어 있는 것)는 색인하지 않는다.
- AI가 작성한 초안은 감수자 2인의 승인 없이 `reviewed`가 될 수 없다.

## 현재 상태

| 항목 | 상태 |
|---|---|
| 표준 발음법 조문 → 규칙 대응표 | 완료. 30개 항, 규칙 ID 69개, 원문 예시 418개 전수 대조 |
| 표준 발음법 청크 | 30개 생성. 적용 환경(`data/rules/`)은 전문가 검수 전 |
| 특수교육 교육과정 고시 청크 | 원본 확보, 청크 미생성 |
| 샘터 지도서 | 기초편 확인, 청크화 보류 (이용조건 기관 확인 전) |
| 조음 설명·연습법 | 계획 109개(음소 설명 46, 구별 31, 생략 9, 삽입 3, 연습 20), 시범 초안 5개 (모두 `draft`, 감수 전) |
| 이용조건 기관 확인 | 문의문 초안 완료, 미발송 |
| 감수자 섭외 | 계획 완료, 미착수 |
| 평가용 질의셋 | 합성 842개 생성 (실제 질의·전문가 라벨은 없음) |
| 검색·색인 모듈 | 미구현 |

## 구조

```
docs/
  metadata-schema.md       청크 스키마, 태그 체계, 질의·출력 형식
  spr-mapping.md           표준 발음법 항별 규칙 ID 대응표
  source-survey.md         출처별 이용조건과 후보 자료 조사
  articulation-design.md   조음 자료(자체 작성) 설계와 감수 절차
  eval-design.md           검색 평가 설계와 합성 질의셋의 한계
  reviewer-recruitment.md  감수자 섭외 계획
  license-inquiry.md       기관 이용조건 확인 문의 계획·초안
  pilot-review-sheet.md    시범 5개 항목의 감수자용 시트 (자동 생성)
data/
  source/                  표준 발음법 조문 (해설 제외)
  rules/                   규칙별 적용 환경
  chunks/                  생성된 청크 (jsonl)
  articulation/            조음 자료 계획·양식·시범 항목
  eval/                    검색 평가용 합성 질의셋 (queries.jsonl)
  sources.json             출처 레지스트리 (이용조건, 해시)
scripts/
  verify_spr_mapping.py    대응표를 원문과 대조
  build_spr_chunks.py      표준 발음법 청크 생성
  plan_articulation.py     조음 자료 작성 계획표 생성
  articulation_tools.py    조음 항목 검증, 감수자용 시트 생성
  build_eval_queries.py    평가용 합성 질의셋 생성
```

## 실행

파이썬 3.11, 외부 패키지 없음.

```bash
python scripts/verify_spr_mapping.py      # 대응표 ↔ 원문 전수 대조
python scripts/build_spr_chunks.py        # 청크 생성
python scripts/plan_articulation.py       # 조음 자료 계획표
python scripts/articulation_tools.py validate   # 조음 항목 검증
python scripts/articulation_tools.py sheet      # 감수자용 시트 생성
python scripts/build_eval_queries.py            # 평가용 합성 질의셋 생성
```

위 스크립트는 `data/raw/`나 `data/extracted/` 없이 동작합니다.

## 원본 자료 받기

원본 PDF와 추출 텍스트는 재배포 문제로 저장소에 없습니다(`.gitignore`). 필요하면 직접 받아 `data/raw/`에 넣고 해시로 확인합니다. 이용조건은 [docs/source-survey.md](docs/source-survey.md)를 먼저 읽습니다.

| 자료 | 출처 | 파일 | SHA-256 |
|---|---|---|---|
| 특수교육 교육과정 [별책2] (국가교육위원회 고시 제2026-2호 일부개정 포함) | 국가교육과정정보센터(`ncic.re.kr`) 원문 및 해설서, 로그인 불필요. `https://ncic.re.kr/inv/org/download.do?year=2026&seq=10004196&orgType=ogi4` | `data/raw/ncic/ncic-2022-special-ed-byeolchaek2-2026-2.pdf` (6,911,540 B) | `fd8a7f3dec9441a73129e3ecc576888dd7395ac6ef540cd7a93fb7ff5e91cfac` |
| 사회통합프로그램 한국어와 한국문화 기초편 교사용 지도서 | 한국어교수학습샘터(`klp.korean.go.kr`), **로그인 필요**. 상세 화면 `…/settler/view.do?organizationSeq=4392` | `data/raw/kcenter/kcenter-kiip-basic-teacher-guide.pdf` (11,435,262 B) | `2d61459e54ccca292ef0c2d1314db34069e5225e892d79e48053cd002a391cef` |
| 2022 개정 … 국어과(청각장애) 시안 개발 연구 | 국립특수교육원(`nise.go.kr`) 교육과정 보고서 게시판 | `data/raw/nise/nise-2022-korean-hearing-draft.pdf` (2,883,965 B) | `0dd905ef8078863a6d801e50f25173fc162520bb8e25240b6c2ff2ea4a69333a` |

- 국립특수교육원 시안은 같은 성취기준이 공식 고시에 있어 **사용하지 않습니다.** 공공누리 표시도 없습니다.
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
