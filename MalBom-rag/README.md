# MalBom RAG · 발음 설명의 근거 조회

아동이 연습한 낱말에서 목표 발음과 관측 음소가 달랐을 때, 치료사가 그 차이를 설명하는 데 쓸 수 있는 규칙과 출처를 찾습니다. 예를 들어 같은 받침에서도 뒤 음절의 첫소리에 따라 적용할 규칙이 달라집니다. 조회기는 음소 정렬 결과와 글자 위치를 함께 보고, 설명을 뒷받침할 자료가 충분할 때만 인용을 반환합니다. [프로젝트 소개](../README.md)

## 자료가 설명에 쓰이기까지

| 단계 | 입력과 처리 | 구현 |
| --- | --- | --- |
| 원문 정리 | 표준 발음법 조문과 교육과정 발췌를 규칙·출처가 붙은 작은 문서(청크)로 나눕니다. 조음 설명에는 감수 상태를 함께 기록합니다. | [자료 카탈로그](docs/data-catalog.md) · [출처 레지스트리](data/sources.json) |
| 사용 범위 결정 | 출시 단계별로 허용한 항목을 모으고 출처의 이용 조건과 검수 상태를 확인합니다. 문구를 그대로 보여줄 자료와 설명에 활용할 수 있는 자료를 구분합니다. | [단계별 목록](data/release/enabled.json) · [출시 점검](scripts/release_tools.py) |
| 음소 차이와 규칙 연결 | 인식 결과 어댑터는 대치·삽입·삭제를 질의로 바꿉니다. 규칙 ID를 받은 경로는 해당 조문의 근거를 찾습니다. WAS의 음절별 설명 경로는 정렬된 음소, 앞뒤 문맥, 표기에서 조건에 맞는 후보를 찾습니다. | [실험 입력 어댑터](scripts/malbom_adapter.py) · [규칙 ID 조회](scripts/evidence.py) · [음소 문맥 조회](coach/src/malbom_coach_evidence/phone_context.py) |
| 근거 전달 | Python 패키지가 출처와 버전이 있는 근거를 제공합니다. WAS는 이 패키지의 고정된 휠을 설치해 음소별 근거 조회와 보호자 발음 질문에 사용합니다. | [패키지 정의](coach/pyproject.toml) · [WAS 의존성](../MalBom-was/pyproject.toml) · [WAS 검색 API](../MalBom-was/app/analysis/rag.py) |

## 연습 결과와 일반 질문의 차이

**특정 아동의 연습 결과**에 대해 보호자 코치가 근거를 인용할 때는 서버가 전달한 발화와 음절 위치, 문제 코드, 치료사가 승인한 자료의 ID·버전을 확인합니다. 출시 목록에도 포함되고 인용이 허용된 자료만 LangChain `Document`로 반환합니다. 조건에 맞는 근거가 없으면 응답 상태는 `no_evidence`입니다. [조회기](coach/src/malbom_coach_evidence/retriever.py) · [입출력 계약과 예시](docs/coach-evidence-contract.md)

**보호자의 일반 발음 질문**은 아동의 연습 기록 없이 처리합니다. 낱말·짧은 문장의 읽는 법은 사전과 발음 규칙에 연결하고, 내부 파일럿의 일반 자료 검색은 이용 범위가 확인된 문서만 대상으로 합니다. 파일럿의 하이브리드 검색은 로컬 임베딩 모델을 사용할 수 없으면 키워드 검색으로 전환합니다. [보호자 질의 처리](coach/src/malbom_coach_evidence/caregiver_reference.py) · [문장 발음](coach/src/malbom_coach_evidence/sentence_pronunciation.py) · [파일럿 검색 구현](coach/src/malbom_coach_evidence/general_search.py)

## 로컬 실행

통합 저장소 루트에서 실행합니다. 코치 패키지는 Python 3.11 이상과 `langchain-core`를 사용합니다.

```bash
cd MalBom-rag
python -m pip install -e ./coach
python scripts/check_all.py
python scripts/malbom_adapter.py selftest
python scripts/coach_evidence.py check
python -m unittest discover -s tests -p "test_coach*.py"
```

자료 점검은 원문 해시, 청크 재생성 결과, 규칙 ID와 출시 목록을 확인합니다. 원본 PDF와 추출 텍스트를 따로 준비해야 하는 대조 항목도 있습니다. 합성 질의로 수행한 시험의 범위와 한계는 [평가 설계](docs/eval-design.md)에 기록되어 있습니다.

## 자료 이용 범위

팀 원본은 비공개입니다. 내부 시험용 자료에는 기관의 이용 조건 확인이나 감수자 기여분의 권리 합의가 남아 있습니다. `internal-test`의 허용 목록은 팀 내부 시험 범위이며 공개 단계인 `stage-1`, `stage-2`의 목록은 비어 있습니다. 별도 공개를 검토할 때는 코드와 자료의 조건, 원본 커밋에 포함된 파일까지 확인해야 합니다. [출시 기준](docs/release-plan.md) · [이용 조건 조사](docs/source-survey.md) · [자료별 검증 현황과 원본 확보 방법](https://github.com/MoMuSE-AI/MalBom-rag/blob/1e627b24f82451bf3726e88e425ab5623119c31f/README.md)
