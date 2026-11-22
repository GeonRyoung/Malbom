# RAG 메타데이터 스키마 · 태그 체계

- 문서 버전: v0.3 (초안 — 9장의 미결 사항이 닫히면 v1.0으로 확정)
- 작성일: 2026-11-12
- 범위: 파이프라인 ③ "RAG 내부 — 자료 구축과 실행 시 검색"에서 쓰는 청크 메타데이터, 통제 어휘(태그), 질의·출력 객체

이 문서의 목적은 하나입니다. **①·②가 내보내는 값과 청크에 붙는 태그가 같은 어휘를 쓰게 하는 것.**
태그가 어긋나면 필터 단계에서 정답 청크가 걸러져 버리고, 그 뒤의 재정렬·근거 검사는 복구할 수 없습니다.

---

## 1. 설계 원칙

1. **판정은 RAG가 바꾸지 않는다.** RAG는 ②의 분석 결과를 설명할 근거만 찾는다. 근거가 없으면 "근거 부족"을 돌려준다.
2. **규범 설명은 조회, 연습법은 검색.** ①의 발음 변환이 적용한 규칙 ID(`rule_id`)가 넘어오면 규범 청크는 ID로 직접 조회한다. 하이브리드 검색은 규칙 ID가 없는 자료(지도서·교육과정)에 쓴다.
3. **규칙·적용 조건·예외는 한 청크.** "다만", "붙임"을 본문에서 떼어내지 않는다.
4. **태그는 통제 어휘만.** 자유 입력 금지. 새 값이 필요하면 이 문서를 먼저 고친다.
5. **파생 가능한 값은 손으로 달지 않는다.** 예: 차이 세부 유형은 음소 자질표에서 계산한다(5.2).
6. **이용조건과 검수 상태는 필수 필드.** 비어 있으면 색인에 넣지 않는다.

---

## 2. 출처 레지스트리 (`sources`)

청크마다 반복하지 않고 출처 단위로 한 번만 기록한다. 청크는 `source_id`로 참조한다. 파일은 `data/sources.json`.

| 필드 | 타입 | 필수 | 설명 |
|---|---|---|---|
| `source_id` | string | ✔ | 소문자·하이픈. 예: `nikl-spr` |
| `title` | string | ✔ | 자료 정식 명칭 |
| `publisher` | string | ✔ | 발행 기관 |
| `source_type` | enum | ✔ | `norm` / `dictionary` / `guide` / `curriculum` / `own` (프로젝트가 직접 작성하고 감수한 자료. [articulation-design.md](articulation-design.md)) |
| `authority` | int | ✔ | 충돌 시 우선순위. 1이 가장 높음 (2.1) |
| `version` | string | ✔ | 고시 번호·판·개정 연도. 원문에서 확인해 기입 |
| `published_at` | date | ✔ | 고시일·발행일 |
| `license` | string | ✔ | 원문에 표시된 이용조건 그대로 |
| `license_checked_at` | date | ✔ | 이용조건을 확인한 날짜 |
| `display_policy` | enum | ✔ | `verbatim` / `verbatim_only` / `paraphrase_only` / `internal_only` (2.2) |
| `commercial_use` | bool | ✔ | 상업적 이용이 허용되는지. 공공누리 제2·4유형은 `false` |
| `scope_note` | string |  | 일부만 공개된 자료의 수록 범위 |
| `origin_url` | string |  | 내려받은 위치 |
| `file_hash` | string | ✔ | 원본 파일 SHA-256. 개정 감지용 |

### 2.1 `authority` (충돌 시 우선순위)

| 값 | 대상 | 예 |
|---|---|---|
| 1 | 규범 (`norm`) | 표준 발음법 |
| 2 | 규범 해설·사전 (`dictionary`) | 규범 해설, 표준국어대사전 발음 정보 |
| 3 | 교육과정 (`curriculum`) | 국립특수교육원 교육과정 자료 |
| 4 | 지도서 (`guide`), 자체 작성 자료 (`own`) | 한국어교수학습샘터 교재 지도서, 조음 자료 (`own-artic`) |

"무엇이 표준 발음인가"는 1·2가 결정한다. 3·4는 "어떻게 연습하는가"에만 쓴다.
3·4의 내용이 1과 어긋나면 그 청크는 `review_status = rejected`로 돌린다.

### 2.2 `display_policy`

값마다 **사용자 화면에 원문을 보여 줄 수 있는지**, **설명 LLM의 입력(근거 텍스트)으로 줄 수 있는지**, **바꿔 쓰기를 해도 되는지**를 함께 정한다.

| 값 | 화면에 원문 | LLM 입력 | 바꿔 쓰기 | 의미 |
|---|---|---|---|---|
| `verbatim` | ✔ 출처와 함께 | ✔ | ✔ | 원문 인용도, 설명 LLM의 바꿔 쓰기도 가능 |
| `verbatim_only` | ✔ **원문 카드로만** | **✘ 금지** | ✘ | 변경 금지 조건이 붙은 자료(공공누리 제3·4유형). 원문을 바꾸지 않고 보여 주는 것만 허용. 원문을 LLM에 넣어 파생 문장을 만들 수 있는지 불분명하므로 입력도 막는다 |
| `paraphrase_only` | ✘ 출처만 표기 | ✔ | ✔ | 설명 LLM의 근거로 쓰되 원문은 보여 주지 않음 |
| `internal_only` | ✘ 출처 포함 일체 비노출 | ✔ (판단 보조에 한정) | 해당 없음 | 검색·판단 보조에만 쓰고, 응답에 그 내용을 쓰지 않음 |

- **`verbatim_only` 자료는 LLM 입력에서 제외한다.** 이 자료는 설명 생성의 근거가 아니라 **원문 인용 카드**로만 쓴다. 카드는 LLM 없이 결정론적 방식(규칙 ID·키워드·성취기준 코드)으로 화면이 직접 붙인다. 이 구조가 "RAG의 생성(G)"을 쓰지 않고 검색·인용만 쓰는 것이다.
- LLM 입력 가능 여부는 **청크마다 두지 않고 출처의 `display_policy`에서 정해진다.** 같은 출처의 청크는 같은 규칙을 따른다.
- 근거 묶음(8.3)을 만들 때 `verbatim_only` 출처의 청크는 LLM 프롬프트용 `evidence`에 넣지 않고, 별도의 `quote_cards`로 분리한다 (8.3).
- `verbatim_only`가 정말 필요한지(우리 사용자에게 도움이 되는 자료인지)는 자료마다 판단한다. 예를 들어 샘터 사회통합프로그램 지도서는 성인 대상이라 서비스 대상(5~8세)에 맞지 않아 원문 카드로도 가치가 낮다. 샘터 지도서의 유형은 자료마다 달라(유아·초등은 제1유형 표시), 지도서별로 `source_id`를 나눠 정책을 정한다.
- 이 정의는 **보수적 해석**이며 법률 자문이 아니다. LLM 입력이 허용되는지는 기관 답변(문의 질문 B, [license-inquiry.md](license-inquiry.md))으로 확정한다. 허용된다는 답이 오면 `verbatim_only`에서 `verbatim` 또는 `paraphrase_only`로 바꾼다. (2026-11-20 국립국어원 회신: 샘터 유아 5·6수준 지도서는 제1유형 + AI학습 유형이며 내부 참고·원문 인용·바꿔 쓰기가 모두 가능하다고 답해 `verbatim`으로 정했다. 출처 표시와 동일·유사 산출물 방지가 조건이다.)

### 2.3 등록 예정 출처

| `source_id` | 자료 | `source_type` | 비고 |
|---|---|---|---|
| `nikl-spr` | 국립국어원 표준 발음법 (표준어 규정 제2부) | `norm` | 핵심 자료. 30개 항 전체. `version`: 문화체육관광부 고시 제2017-13호, `published_at`: 2017-03-28 |
| `nikl-spr-exp` | 표준 발음법 해설 | `dictionary` | 항별 해설 |
| `nikl-orth` | 한글 맞춤법 | `norm` | 발음 설명에 필요한 항만 (사이시옷 등) |
| `kcenter-guide-*` | 한국어교수학습샘터 교재 지도서 | `guide` | **공개된 범위만.** 권별로 `source_id` 분리 |
| `nise-curr-*` | 국립특수교육원 교육과정 자료 | `curriculum` | 자료별로 `source_id` 분리 |

`license`, `version`, `display_policy`는 원문 확인 전이므로 비워 둔다(9장 미결 1).

---

## 3. 청크 스키마 (`chunks`)

### 3.1 공통 필드

| 필드 | 타입 | 필수 | 쓰이는 단계 | 설명 |
|---|---|---|---|---|
| `chunk_id` | string | ✔ | 전체 | 3.4의 규칙을 따름 |
| `parent_id` | string |  | 컨텍스트 확장 | 상위 청크(장·단원) |
| `source_id` | string | ✔ | 필터·근거 검사 | 2장 참조 |
| `chunk_role` | enum | ✔ | 필터·묶음 | 3.2 |
| `locator` | object | ✔ | 출처 표기 | `{chapter, article, section, page}` 중 해당하는 것 |
| `cite_label` | string | ✔ | 화면 | 사람이 읽는 출처. 예: "표준 발음법 제17항" |
| `text` | string | ✔ | 설명 LLM | 원문. 줄바꿈·예시 표기 보존 |
| `search_text` | string | ✔ | 임베딩·키워드 | 검색용 텍스트 (3.5) |
| `review_status` | enum | ✔ | 필터·근거 검사 | `draft` / `reviewed` / `rejected` |
| `reviewed_by` | string 또는 string[] |  | 감사 | 검수자 식별자. 한 명이면 문자열, 여러 명이면 배열 |
| `reviewed_at` | date |  | 감사 | |
| `schema_version` | string | ✔ | 마이그레이션 | 이 문서의 버전 |
| `ingested_at` | datetime | ✔ | 운영 | 색인할 때 기록. 청크 파일(`data/chunks/*.jsonl`)에는 넣지 않는다 |

실행 시 검색은 `review_status = reviewed`인 청크만 대상으로 한다.

#### 3.1-1 `reviewed`로 바꾸는 승인 기준

| 대상 | 필요한 승인 | 검수자 자격 | 결정 |
|---|---|---|---|
**승인은 해당 분야 전문가 1인이다**(팀 결정 2026-11-17. 이전 기준은 조음 항목 등에 2인이었다).

| 대상 | 필요한 승인 | 전문가의 분야 |
|---|---|---|
| 표준 발음법 **규범 청크**의 AI 작성 필드(규칙 요약, 현상 태그, 적용 환경, 필요한 정보 분류, 예외) | **1인** | 국어음운론 |
| 조음 항목(자체 조음 자료) | **1인** | 언어재활사 또는 특수교사 |
| 교육과정·지도서 청크 | **1인** | 특수교사 등 해당 분야 |

`reviewed`로 바꾸는 조건은 다음과 같다.

1. 원문 본문·예시의 자동 대조가 통과해 있다(`check_all.py`). 조음 항목은 `articulation_tools.py validate`가 통과해 있다.
2. 검수자의 식별자와 날짜를 `reviewed_by`, `reviewed_at`에 남긴다.
3. 검수자가 '모름'으로 표시한 항목은 승인하지 않는다. '수정'으로 표시한 항목은 고친 뒤에 `reviewed`로 바꾼다.
4. 검수자와의 서면 합의(성함 표기, 의견의 이용 범위)가 끝나 있다.

**1인으로 둔 이유**: 전문가를 여러 명 모시는 것이 현실적으로 어렵다는 팀 판단이다. 규범은 원문이 있어 자동으로 대조할 수 있고, 1단계에서는 AI 작성 필드를 사용자 응답에 내보내지 않는다.
**남는 위험**: 한 사람의 오류나 편향을 걸러 줄 사람이 없다. 특히 **조음 항목은 아이의 신체 동작을 안내**하므로 한 사람의 오류가 직접 아이에게 닿을 수 있다. 보완책은 다음과 같다.
- 항목마다 `open_questions`를 모두 답변하고 본문에 반영한 뒤 승인한다(release-plan G2-2).
- 항목별 켜기·끄기 스위치를 두고, 오류 신고나 이후 검수에서 틀린 곳이 나오면 즉시 끄고 `draft`로 되돌려 이력을 남긴다.
- 사용자 프로필에 맞지 않는 단서는 걸러진다(G2-5).
- 시범 5개를 먼저 감수해 양식과 절차를 확인한다.

`scripts/check_all.py`와 `articulation_tools.py validate`가 `reviewed` 항목에 승인한 검수자가 있는지 확인한다.

### 3.2 `chunk_role`

| 값 | 의미 | 주 출처 |
|---|---|---|
| `rule` | 규칙 본문 + 그 규칙의 다만·붙임·예시 | `norm` |
| `commentary` | 규칙에 대한 해설 | `dictionary` |
| `practice` | 연습 활동·지도 방법 | `guide`, `curriculum` |
| `articulation` | 조음 방법 설명 (혀·입술 위치, 기류 등) | `guide`, `curriculum` |
| `standard` | 성취기준과 그 해설 | `curriculum` |
| `guideline` | 교수·학습 유의점·적용 시 고려 사항 | `curriculum` |

교육과정 청크(`standard`, `guideline`)는 음소·규칙 필드(`rule_ids`, `target_phonemes`, `conditions`)가 비어 있고, 대신 `topics`(검색용 주제 태그. 프로젝트가 부여), `audience`, `related_codes`, `usage`를 쓴다. `usage = tone_guideline`인 청크는 검색 결과에 의존하지 않고 설명 LLM의 시스템 프롬프트에도 반영한다. `locator`에는 `code`(성취기준 코드), `subject`, `band`, `pdf_pages`가 들어간다.

### 3.3 언어 태그 필드

| 필드 | 타입 | 필수 | 적용 `chunk_role` | 설명 |
|---|---|---|---|---|
| `rule_ids` | string[] | `rule`·`commentary`는 ✔ | rule, commentary | 4.1. ①과 공유하는 키. 항 단위 청크 하나가 본문·다만·붙임의 ID를 모두 가진다 |
| `rules` | object[] | `rule`은 ✔ | rule | 하위 규칙별 정보: `{rule_id, where, summary, phenomena, requires, variant}`. `variant`는 `single` / `variants` / `disallowed` / `null`. 청크 수준의 `phenomena`·`requires`는 이 값들의 합집합 |
| `requires` | enum[] | `rule`은 ✔ | rule | 규칙 적용 판정에 필요한 정보: `phon` / `morph` / `lexical` / `prosody`. 정의는 [spr-mapping.md](spr-mapping.md) 1.3 |
| `phenomena` | enum[] | ✔ | 전체 | 4.2의 값. 해당 없으면 `["none"]` |
| `target_phonemes` | string[] | ✔ | 전체 | 이 청크가 다루는 **표면(발음) 음소**. 5.1 표기 |
| `conditions` | object[] | `rule`은 ✔ | rule | 적용 환경 (3.3.1) |
| `has_exception` | bool | `rule`은 ✔ | rule | 다만·예외 조항 포함 여부 |
| `exceptions` | object[] |  | rule | 예외 환경. `conditions`와 같은 구조 + `note` |
| `examples` | object[] |  | 전체 | `{rule_id, spelling, pronunciations[]}`. 선택 키: `steps[]`(원문이 `→`로 보인 중간 발음), `disallowed[]`(원문이 ×로 표시한 발음), `morph_split`(원문의 `-` 경계 표기). 허용 발음이 여럿이면 `pronunciations`에 모두, 원문이 발음을 적지 않았으면 빈 배열. `rule_id`는 규범 청크에서만 |
| `diff_types` | enum[] | `practice`·`articulation`은 ✔ | practice, articulation | 이 자료가 다루는 차이 유형. 6.1 |
| `diff_subtypes` | enum[] |  | practice, articulation | 6.2 |
| `error_origins` | enum[] | ✔ | 전체 | 6.3. 총칙·목록처럼 해당이 없으면 빈 배열 |
| `practice_type` | enum |  | practice | 7.1 |
| `cue_modalities` | enum[] |  | practice, articulation | 7.2 |
| `unit_level` | enum |  | practice | `phoneme` / `syllable` / `word` / `sentence` |
| `audience` | enum[] |  | practice, standard | 7.3 |

#### 3.3.1 `conditions` 구조

규칙이 적용되는 환경을 기계가 비교할 수 있게 적는다. 여러 환경이면 객체를 여러 개 둔다.

```json
{
  "rule_id": "SPR-17",
  "position": "coda",
  "self": ["ㄷ", "ㅌ"],
  "right": ["ㅣ"],
  "left": null,
  "boundary": "grammatical_morpheme",
  "result": ["ㅈ", "ㅊ"]
}
```

| 키 | 값 | 설명 |
|---|---|---|
| `rule_id` | string | 이 환경이 속한 하위 규칙. 청크의 `rule_ids` 중 하나 |
| `position` | `onset` / `nucleus` / `coda` | 변화가 일어나는 자리 |
| `self` | 음소[] 또는 5.4의 부류명 | 변화 전(표기) 음소. `∅`는 초성 자리가 빈 경우 |
| `left`, `right` | 음소[] 또는 5.4의 부류명 | 앞·뒤 환경. 없으면 `null` |
| `boundary` | `none` / `grammatical_morpheme` / `lexical_morpheme` / `word` / `any` | 경계 조건. 조사·어미·접미사는 `grammatical_morpheme`, 실질 형태소는 `lexical_morpheme` |
| `result` | 음소[] 또는 `∅` | 변화 후(발음) 음소. `∅`는 발음하지 않음. 자리가 옮겨질 수 있다(받침 → 뒤 음절 첫소리) |
| `note` | string (선택) | 구조로 표현하지 못한 조건 (예: "한자어", "용언의 어간 말음") |
| `allows_variants` | bool (선택) | `result`의 여러 값이 모두 허용 발음일 때 `true` (4.3) |
| `disallowed` | 음소[] (선택) | 규범이 명시적으로 인정하지 않는 발음 (4.3) |

`boundary`는 ①이 형태소 분석 결과를 넘겨줄 수 있을 때만 필터에 쓴다. 못 넘겨주면 재정렬 단계의 참고 정보로만 쓴다(9장 미결 3).

### 3.4 `chunk_id` 규칙

`{source_id}:{위치}[:{세부}]`

| 예 | 의미 |
|---|---|
| `nikl-spr:art17` | 표준 발음법 제17항 (본문 + 붙임 + 예시 한 덩어리) |
| `nikl-spr:ch05` | 제5장 (부모 청크) |
| `nikl-spr-exp:art17` | 제17항 해설 |
| `kcenter-guide-01:u03:act02` | 지도서 1권 3단원 활동 2 |
| `nise-curr-01:std-0412` | 교육과정 자료 1의 성취기준 |

`parent_id`가 가리키는 장(章) 레코드는 `data/chunks/{source_id}.parents.jsonl`에 따로 둔다(`chunk_id`, `title`, `children`). 본문을 중복 저장하지 않고, 필요할 때 `children`으로 펼친다.

개정판을 받으면 `chunk_id`는 유지하고 `sources.version`과 `file_hash`만 바꾼 뒤 재색인한다.
항 번호 체계가 바뀐 개정이면 새 `source_id`를 만든다.

### 3.5 `search_text` 작성 규칙

원문만 임베딩하면 "제17항" 같은 조문은 질의와 어휘가 겹치지 않는다. 아래 순서로 이어 붙인다.

```
[현상] 구개음화, ㅎ과 결합한 거센소리
[규칙] 제17항: (요약) / 제17항 붙임: (요약)
[본문]
(원문 — 예시 포함)
```

앞 두 줄은 `phenomena`의 한국어 명칭과 `rules[].summary`에서 자동 생성한다. 손으로 쓰지 않는다.

### 3.6 청크 예시

규범 청크:

```json
{
  "chunk_id": "nikl-spr:art17",
  "parent_id": "nikl-spr:ch05",
  "source_id": "nikl-spr",
  "chunk_role": "rule",
  "locator": {"chapter": 5, "chapter_title": "음의 동화", "article": 17},
  "cite_label": "표준 발음법 제17항",
  "rule_ids": ["SPR-17", "SPR-17-b1"],
  "rules": [
    {"rule_id": "SPR-17", "where": "제17항", "summary": "…", "phenomena": ["palatalization"], "requires": ["morph"], "variant": "single"},
    {"rule_id": "SPR-17-b1", "where": "제17항 붙임", "summary": "…", "phenomena": ["palatalization", "h_aspiration"], "requires": ["morph"], "variant": "single"}
  ],
  "requires": ["morph"],
  "phenomena": ["palatalization", "h_aspiration"],
  "target_phonemes": ["ㅈ@onset", "ㅊ@onset"],
  "conditions": [
    {"rule_id": "SPR-17", "position": "coda", "self": ["ㄷ", "ㅌ", "ㄾ"], "left": null, "right": ["ㅣ"],
     "boundary": "grammatical_morpheme", "result": ["ㅈ", "ㅊ"]},
    {"rule_id": "SPR-17-b1", "position": "coda", "self": ["ㄷ"], "left": null, "right": ["ㅎ"],
     "boundary": "grammatical_morpheme", "result": ["ㅊ"], "note": "접미사 '히'"}
  ],
  "has_exception": false,
  "exceptions": [],
  "examples": [
    {"rule_id": "SPR-17", "spelling": "굳이", "pronunciations": ["구지"]},
    {"rule_id": "SPR-17", "spelling": "밭이", "pronunciations": ["바치"]},
    {"rule_id": "SPR-17-b1", "spelling": "굳히다", "pronunciations": ["구치다"]}
  ],
  "error_origins": ["rule_not_applied"],
  "review_status": "draft",
  "schema_version": "0.3"
}
```

연습법 청크 (내용은 형식을 보이기 위한 가상 예시):

```json
{
  "chunk_id": "kcenter-guide-01:u03:act02",
  "source_id": "kcenter-guide-01",
  "chunk_role": "practice",
  "locator": {"unit": 3, "page": 47},
  "cite_label": "(지도서 명칭) 3단원, 47쪽",
  "phenomena": ["none"],
  "target_phonemes": ["ㅂ@onset", "ㅃ@onset", "ㅍ@onset"],
  "diff_types": ["substitution"],
  "diff_subtypes": ["phonation"],
  "error_origins": ["articulation"],
  "practice_type": "minimal_pair",
  "cue_modalities": ["visual_lip", "tactile_airflow"],
  "unit_level": "word",
  "audience": ["elementary"],
  "review_status": "draft",
  "schema_version": "0.3"
}
```

---

## 4. 규칙 ID와 음운 현상 태그

### 4.1 `rule_id`

형식: `SPR-{항 번호}` + 필요하면 `-{세부}`. 예: `SPR-17`, `SPR-12-1`(제12항 1), `SPR-5-d3`(제5항 다만 3).
전체 69개 ID와 부여 규칙은 [spr-mapping.md](spr-mapping.md)에 있다. **규칙 ID의 기준 문서는 그쪽이다.**

①의 발음 변환기가 규칙을 적용할 때 같은 ID를 남기면, ③은 `rule_id`로 규범 청크를 바로 가져온다.
한 음소에 규칙이 연쇄 적용되면(예: 평파열음화 → 비음화) 적용 순서대로 배열로 넘긴다.

### 4.2 `phenomena` 통제 어휘

태그 목록과 대표 예시. 항·다만·붙임 단위의 전체 대응은 [spr-mapping.md](spr-mapping.md)에 있으며, 고시 제2017-13호 원문과 대조를 마쳤다.

| 태그 | 한국어 명칭 | 표준 발음법 | 예 | 평가 범위 |
|---|---|---|---|---|
| `vowel_monophthong` | 단모음 발음 | 제4항 | ㅚ, ㅟ의 이중모음 발음 허용 | 포함 |
| `vowel_diphthong` | 이중모음 발음 | 제5항 | 가져[가저], 주의[주의/주이] | 포함 |
| `vowel_length` | 음의 길이 | 제6·7항 | 눈보라[눈ː보라] | **제외 권장** (9장 미결 4) |
| `coda_neutralization` | 받침의 대표음 발음 | 제8·9항 | 키읔[키윽], 옷[옫] | 포함 |
| `cluster_simplification` | 겹받침 발음 | 제10·11항 | 넋[넉], 닭[닥], 밟다[밥ː따] | 포함 |
| `h_aspiration` | ㅎ과 결합한 거센소리 | 제12항 1 (붙임 1·2 포함) | 놓고[노코], 각하[가카] | 포함 |
| `h_fortis_s` | ㅎ+ㅅ → ㅆ | 제12항 2 | 닿소[다ː쏘] | 포함 |
| `h_nasal` | ㅎ+ㄴ → ㄴ | 제12항 3 | 놓는[논는] | 포함 |
| `h_deletion` | ㅎ을 발음하지 않음 | 제12항 3 붙임, 제12항 4 | 않네[안네], 낳은[나은] | 포함 |
| `liaison` | 연음 | 제13·14항 | 옷이[오시], 넋이[넉씨] | 포함 |
| `liaison_after_neutral` | 대표음으로 바꾼 뒤 연음 | 제15항 | 겉옷[거돋], 맛없다[마덥따] | 포함 |
| `letter_name` | 한글 자모 이름의 받침 | 제16항 | 디귿이[디그시] | 포함 (빈도 낮음) |
| `palatalization` | 구개음화 | 제17항 | 굳이[구지], 밭이[바치] | 포함 |
| `nasalization_obstruent` | 장애음의 비음화 | 제18항 | 먹는[멍는], 밥물[밤물] | 포함 |
| `nasalization_liquid` | ㄹ의 비음화 | 제19항, 제20항 다만 | 담력[담ː녁], 협력[협녁→혐녁], 의견란[의ː견난] | 포함 |
| `lateralization` | 유음화 | 제20항 (다만 제외) | 신라[실라], 칼날[칼랄] | 포함 |
| `place_assim_disallowed` | 조음 위치 동화 불인정 | 제21항 | 감기[감ː기] (×[강ː기]) | 포함 — 4.3 참고 |
| `glide_insertion_allowed` | '어'의 [여] 발음 허용 | 제22항 | 되어[되어/되여] | 포함 (복수 허용) |
| `tensification` | 경음화 | 제23~28항 | 국밥[국빱], 신고[신ː꼬], 갈등[갈뜽] | 포함 |
| `n_insertion` | ㄴ 첨가 | 제29항 | 솜-이불[솜ː니불], 색-연필[생년필] | 포함 |
| `sai_siot` | 사이시옷 발음 | 제30항 | 냇가[내ː까/낻ː까], 콧날[콛날→콘날] | 포함 |
| `none` | 음운 변동과 무관 | — | 조음법·연습법 일반 | — |

경음화(제23~28항)는 조건이 서로 달라 `rule_id`로 구분한다(`SPR-23` ~ `SPR-28`). 태그는 하나로 둔다.

### 4.3 복수 허용 발음의 처리

제5항·제22항·제30항처럼 발음을 둘 이상 허용하는 항은 `conditions[].result`에 허용형을 모두 적고,
`conditions[].allows_variants: true`를 추가한다. ④의 판정 로직이 "허용 발음 규칙"을 볼 때 이 값을 쓴다.
제21항은 반대로 **허용하지 않는 발음**을 명시하므로 `conditions[].disallowed: [...]`에 적는다.

---

## 5. 음소 표기와 자질표

### 5.1 음소 표기

`{자모}@{자리}` — 자리는 `onset` / `nucleus` / `coda`.

- 초성 19: ㄱ ㄲ ㄴ ㄷ ㄸ ㄹ ㅁ ㅂ ㅃ ㅅ ㅆ ㅇ(없음) ㅈ ㅉ ㅊ ㅋ ㅌ ㅍ ㅎ → 초성 ㅇ은 음소가 아니므로 표기하지 않는다
- 중성 21: 단모음 ㅏ ㅐ ㅓ ㅔ ㅗ ㅚ ㅜ ㅟ ㅡ ㅣ / 이중모음 ㅑ ㅒ ㅕ ㅖ ㅘ ㅙ ㅛ ㅝ ㅞ ㅠ ㅢ
- 종성 7: ㄱ ㄴ ㄷ ㄹ ㅁ ㅂ ㅇ (발음 기준)

`target_phonemes`와 질의 객체는 항상 **발음형(표면) 음소**를 쓴다. 표기형은 `conditions[].self`와 `examples[].spelling`에만 둔다.

> **②의 CTC 출력 음소 집합과 1:1로 맞아야 한다.** ②가 ㅐ/ㅔ를 합쳐서 내보내거나 초성·종성을 구분하지 않으면 이 절을 ②에 맞춰 고친다(9장 미결 2).
>
> **확인 (2026-11-22):** ②(Malbom-ai)의 출력 음소는 47개(0번 CTC 빈 기호 + 자음 18 + 모음 21 + 받침 7)이고 이 절과 1:1로 맞는다. ㅐ/ㅔ, ㅚ/ㅙ/ㅞ를 합치지 않고, 초성 자음과 받침(종성 7)을 구분하며, 초성 ㅇ은 음소가 아니다. 기호 대응표는 `data/rules/malbom-phone-map.json`(예: `k0` → `ㄱ@onset`, `kf` → `ㄱ@coda`)이고, 변환은 `scripts/malbom_adapter.py`가 한다. 확인한 Run은 한 개이며 모델 버전이 바뀌면 다시 대조한다.

### 5.2 자음 자질표

차이 세부 유형(6.2)을 자동 계산하는 근거. 목표 음소와 관측 음소의 행을 비교해 달라진 열이 세부 유형이 된다.

| 음소 | `place` | `manner` | `phonation` | `lip_visible` |
|---|---|---|---|---|
| ㅂ ㅃ ㅍ | bilabial (양순) | stop (파열) | lax / tense / aspirated | ✔ |
| ㅁ | bilabial | nasal (비음) | — | ✔ |
| ㄷ ㄸ ㅌ | alveolar (치조) | stop | lax / tense / aspirated | |
| ㅅ ㅆ | alveolar | fricative (마찰) | lax / tense | |
| ㄴ | alveolar | nasal | — | |
| ㄹ | alveolar | liquid (유음) | — | |
| ㅈ ㅉ ㅊ | palatal (경구개) | affricate (파찰) | lax / tense / aspirated | |
| ㄱ ㄲ ㅋ | velar (연구개) | stop | lax / tense / aspirated | |
| ㅇ(종성) | velar | nasal | — | |
| ㅎ | glottal (후두) | fricative | — | |

`lip_visible`은 입 모양만으로 조음 위치를 확인할 수 있는지를 나타낸다. 영상 단서를 쓰는 연습법을 고를 때 참고한다.

### 5.3 모음 자질표

| 음소 | `height` | `backness` | `rounded` |
|---|---|---|---|
| ㅣ | high | front | |
| ㅟ | high | front | ✔ |
| ㅡ | high | back | |
| ㅜ | high | back | ✔ |
| ㅔ | mid | front | |
| ㅚ | mid | front | ✔ |
| ㅓ | mid | back | |
| ㅗ | mid | back | ✔ |
| ㅐ | low | front | |
| ㅏ | low | back | |

이중모음은 `glide`(`j` / `w` / `ɰ`) + 단모음으로 분해해 비교한다. 예: ㅑ = j + ㅏ, ㅘ = w + ㅏ, ㅢ = ɰ + ㅣ.

### 5.4 음소 부류명

`conditions`의 `left` / `right`에 음소 목록 대신 쓸 수 있다.

| 부류명 | 구성 |
|---|---|
| `V` | 모든 모음 |
| `V_i` | ㅣ와 j계 이중모음 (ㅣ ㅑ ㅕ ㅛ ㅠ) |
| `C` | 모든 자음 |
| `#` | 어말 |
| `∅` | 소리 없음 — 초성 자리가 비었거나, 발음하지 않음 |

부류명은 이 다섯 개만 쓴다. 그 밖의 묶음(예: ㄱ ㄷ ㅂ ㅅ ㅈ)은 음소를 나열한다.

---

## 6. 차이 유형 태그

### 6.1 `diff_type`

②의 "내용-시간 정렬" 단계가 내보내는 값과 같아야 한다.

| 값 | 의미 |
|---|---|
| `substitution` | 대치 — 목표 음소 자리에 다른 음소 |
| `deletion` | 생략 — 목표 음소가 관측되지 않음 |
| `insertion` | 삽입 — 목표에 없는 음소가 관측됨 |

### 6.2 `diff_subtype`

`substitution`은 5.2·5.3 자질표에서 **자동 계산**한다. 여러 자질이 달라지면 모두 넣는다.

| 값 | 조건 | 예 (목표 → 관측) |
|---|---|---|
| `phonation` | `phonation`만 다름 | ㅂ → ㅃ, ㅌ → ㄷ |
| `place` | `place`가 다름 | ㄷ → ㄱ |
| `manner` | `manner`가 다름 | ㅅ → ㄷ, ㅈ → ㄷ |
| `nasality` | 비음 ↔ 비(非)비음 | ㅂ → ㅁ, ㄴ → ㄷ |
| `vowel_height` | `height`가 다름 | ㅔ → ㅣ |
| `vowel_backness` | `backness`가 다름 | ㅡ → ㅣ |
| `vowel_rounding` | `rounded`가 다름 | ㅗ → ㅓ |
| `glide` | 이중모음의 활음 탈락·교체 | ㅘ → ㅏ |

`deletion` / `insertion`은 자리로 세분한다.

| 값 | 의미 |
|---|---|
| `coda_deletion` | 종성 생략 |
| `onset_deletion` | 초성 생략 |
| `vowel_insertion` | 모음 삽입 (자음 뒤 'ㅡ' 삽입 등) |
| `consonant_insertion` | 자음 삽입 |

### 6.3 `error_origin`

**어떤 종류의 근거를 찾을지**를 결정하는 가장 중요한 분기.

| 값 | 판별 (질의 구성 단계에서 자동) | 찾을 자료 |
|---|---|---|
| `rule_not_applied` | 관측 음소 = 표기형 음소 (글자대로 읽음). 예: '굳이'를 [구디] | `rule`, `commentary` 우선 |
| `articulation` | 관측 음소가 표기형도 발음형도 아님. 예: '굳이'를 [구기] | `articulation`, `practice` 우선 |
| `unknown` | 관측 후보의 신뢰도가 낮거나 `deletion`이라 구분 불가 | 둘 다, 단 근거 부족 판정 기준을 높임 |

같은 `substitution`이라도 원인이 다르면 필요한 설명이 다르다.
글자대로 읽은 경우에 혀 위치를 설명하거나, 조음이 어려운 경우에 조문을 인용하면 모두 틀린 설명이 된다.

---

## 7. 연습법 태그

`guide` / `curriculum` 청크에만 붙인다. **전문가(특수교사·언어재활사) 검수 전에는 `review_status = draft`로 둔다.**

### 7.1 `practice_type`

| 값 | 의미 |
|---|---|
| `articulation_placement` | 조음 위치·방법 안내 |
| `minimal_pair` | 최소대립쌍 구별·산출 |
| `syllable_drill` | 음절 반복 |
| `word_drill` | 낱말 연습 |
| `sentence_drill` | 문장 연습 |
| `rule_explanation` | 발음 규칙을 학습자 수준으로 풀어 설명 |

### 7.2 `cue_modality`

| 값 | 의미 |
|---|---|
| `visual_lip` | 입술·턱 모양 보기 (거울, 영상) |
| `visual_tongue` | 혀 위치 그림·모형 |
| `tactile_vibration` | 목·코의 떨림을 손으로 느끼기 |
| `tactile_airflow` | 손등·종이로 기류 느끼기 |
| `visual_feedback` | 파형·스펙트로그램 등 화면 피드백 |
| `auditory` | 듣고 따라 하기 — 잔존 청력·보조기기 사용자 대상 |

사용자 프로필에 선호 단서가 있으면 재정렬 가산점으로 쓴다. 필터로는 쓰지 않는다(자료가 적어 결과가 비기 쉽다).

### 7.3 `audience`

`early_childhood` / `elementary` / `secondary` / `adult` / `teacher` / `all`

`teacher`는 지도서의 교사용 설명이다. 사용자 화면에 낼 때는 설명 LLM이 학습자 대상 문장으로 바꿔야 하므로 표시해 둔다.

---

## 8. 질의 객체와 출력 객체

### 8.1 질의 객체 (①·② → ③)

음소 구간 하나당 하나.

```json
{
  "segment_id": "utt42-seg07",
  "target": {
    "phoneme": "ㅈ@onset",
    "spelling_phoneme": "ㄷ@coda",
    "char_range": [0, 2],
    "word": "굳이",
    "left": "ㅜ@nucleus",
    "right": "ㅣ@nucleus",
    "rule_ids": ["SPR-17"]
  },
  "observed": {
    "phoneme": "ㄷ@onset",
    "confidence": 0.81
  },
  "diff_type": "substitution",
  "diff_subtypes": ["manner", "place"],
  "error_origin": "rule_not_applied",
  "user": {"audience": "adult", "preferred_cues": ["visual_lip"]}
}
```

| 필드 | 출처 | 비고 |
|---|---|---|
| `target.phoneme`, `char_range`, `word` | ① 목표·허용 음소열 | |
| `target.spelling_phoneme`, `rule_ids` | ① 발음 변환 | ①이 규칙 추적을 남겨야 함 (9장 미결 3) |
| `observed.*`, `diff_type` | ② 구조화된 분석 결과 | |
| `diff_subtypes`, `error_origin` | ③ 질의 구성 단계에서 계산 | 5장 자질표 + 6.3 규칙 |

### 8.2 필드 대응 (질의 ↔ 청크)

| 질의 | 청크 | 단계 | 방식 |
|---|---|---|---|
| `target.rule_ids` | `rule_ids` | 조회 | 포함 — 규범 청크 직접 조회. 일치한 `rule_id`의 `conditions`·`examples`만 근거로 넘김 |
| `target.phoneme` | `target_phonemes` | 필터 | 포함 |
| `diff_type` | `diff_types` | 필터 | 포함 (`practice`·`articulation`만) |
| `error_origin` | `error_origins`, `chunk_role` | 필터 | 6.3의 "찾을 자료" |
| `diff_subtypes` | `diff_subtypes` | 재정렬 | 겹치는 수만큼 가산 |
| `target.left` / `right` | `conditions` | 재정렬·근거 검사 | 환경 일치 여부 |
| `user.audience` | `audience` | 재정렬 | 일치 시 가산, `all`은 중립 |
| `user.preferred_cues` | `cue_modalities` | 재정렬 | 일치 시 가산 |
| — | `review_status`, `display_policy` | 필터·근거 검사 | `reviewed`만, 정책에 따라 노출 |

필터는 결과를 0건으로 만들 수 있으므로 **음소·역할·검수 상태**에만 쓴다. 나머지는 재정렬 점수로 돌린다.

### 8.3 근거 묶음 (③ → ④)

```json
{
  "segment_id": "utt42-seg07",
  "evidence": [
    {
      "chunk_id": "nikl-spr:art17",
      "role": "rule",
      "text": "…",
      "cite_label": "표준 발음법 제17항",
      "display_policy": "verbatim",
      "match": {"via": "rule_id", "condition_matched": true, "exception_hit": false}
    }
  ],
  "quote_cards": [
    {
      "chunk_id": "…",
      "cite_label": "…",
      "text": "원문 그대로",
      "display_policy": "verbatim_only",
      "match": {"via": "code", "code": "…"}
    }
  ],
  "insufficient": false,
  "insufficient_reason": null,
  "conflicts": []
}
```

- `evidence`: 설명 LLM의 입력으로 줄 수 있는 청크 (`display_policy`가 `verbatim`, `paraphrase_only`, `internal_only`).
- `quote_cards`: `verbatim_only` 출처의 청크. **LLM 프롬프트에 넣지 않고** 화면이 원문 그대로 카드로 붙인다 (2.2). 매칭은 규칙 ID·성취기준 코드·키워드 같은 결정론적 방식(`match.via`)으로 한다.
- 두 목록을 섞지 않는다. `quote_cards`의 청크가 `evidence`에 들어 있으면 점검 대상이다.
- `insufficient`는 `evidence` 기준으로 판단한다. `quote_cards`가 있어도 설명 근거가 없으면 "근거 부족"이다.

`insufficient_reason` 통제 어휘:

| 값 | 의미 |
|---|---|
| `no_rule_match` | 규칙 ID도 없고 조건이 맞는 규범 청크도 없음 |
| `no_practice_match` | 설명은 가능하나 연습 자료가 없음 (`insufficient`는 `false`로 두고 사유만 기록) |
| `exception_ambiguous` | 예외 조항 해당 여부를 판정할 수 없음 |
| `conflict_unresolved` | 같은 `authority`의 청크가 서로 충돌 |
| `low_observed_confidence` | 관측 음소 신뢰도가 낮아 `error_origin`이 `unknown` |

---

## 9. 미결 사항

v1.0 확정 전에 닫아야 하는 항목.

| # | 항목 | 결정에 필요한 것 | 영향받는 절 |
|---|---|---|---|
| 1 | 자료별 이용조건·판 정보·`display_policy` | 기관별 이용조건은 확인함 → [source-survey.md](source-survey.md). 남은 것: 서비스의 상업성 여부 결정, 국립특수교육원 자료(제4유형)의 바꿔 쓰기 허락 협의, 개별 파일의 유형 표시 확인 | 2.2, 2.3 |
| ~~2~~ | ~~음소 표기를 ② 출력과 맞추기~~ | **완료 (2026-11-22).** 초성·종성 구분, ㅐ/ㅔ·ㅚ/ㅙ/ㅞ 비병합, 47개 음소가 5.1과 1:1로 일치. `data/rules/malbom-phone-map.json`. 모델 버전이 바뀌면 재대조 | 5.1, 8.1 |
| 3 | ①이 `rule_ids`와 형태소 경계를 넘겨줄 수 있는지 | ① 발음 변환기의 구현 방식. 불가능하면 4.1의 직접 조회를 버리고 `conditions` 매칭으로 대체 | 3.3.1, 4.1, 8.1 |
| 4 | 음의 길이(제6·7항)를 평가 범위에서 뺄지 | ②가 장단을 평가하는지. 평가하지 않으면 청크는 넣되 검색 대상에서 제외 | 4.2 |
| 5 | `authority` 순서 확정 | 교육과정(3)과 지도서(4)의 순서에 대한 전문가 의견 | 2.1 |
| 6 | 연습법 태그(7장) 어휘 검수 | 특수교사·언어재활사 검토. 특히 `cue_modality`와 `audience` 구분 | 7 |
| ~~7~~ | ~~4.2 대응표의 원문 대조~~ | **완료 (2026-11-12).** [spr-mapping.md](spr-mapping.md) 작성, `scripts/verify_spr_mapping.py`로 검증 | 4.2 |

---

## 10. 변경 이력

| 버전 | 날짜 | 내용 |
|---|---|---|
| 0.1 | 2026-11-12 | 초안 |
| 0.2 | 2026-11-12 | 표준 발음법 원문 대조 반영: `rule_id` → `rule_ids`(배열), `requires` 추가, `conditions[].rule_id` 추가, 4.2 예시·항 범위 수정, 미결 7 종료 |
| 0.3 | 2026-11-13 | 표준 발음법 청크 생성 반영: `rules[]` 추가, `examples` 구조 변경(`pronunciations[]`, `steps`, `disallowed`, `morph_split`), `search_text` 형식 변경, 부류명을 `V` `V_i` `C` `#` `∅`로 정리, `conditions[].note` 추가, 장 레코드 파일·출처 레지스트리 파일 위치 명시 |
