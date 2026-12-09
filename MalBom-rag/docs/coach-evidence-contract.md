# 보호자 코치 근거 조회 — Leo(WAS) 연동 계약

작성: Grace · 2026-11-25 · 로컬 전용(푸시/PR 없음). 합성 데이터와 공식 규범 원문(공개 자료)만 쓴다.
현행 기준: ROLE-HANDOFF.md, LEO-WAS-CONTRACT.md. 이 문서는 MalBom-rag 오버레이(docs/coach-evidence-contract.md)와 같다.

## 1. 구성 (MalBom-rag 안)

| 경로 | 역할 |
|---|---|
| coach/ | 설치 가능한 배포 단위 malbom-coach-evidence (조회기, 파일럿 로더, 스냅샷 로더). scripts/ 에 의존하지 않음 |
| scripts/coach_evidence.py | 기존 출시 점검(release_tools.validate, evidence.make_context)을 거쳐 코치 목록을 만드는 다리. 요청 생성 가드. 내보내기 |
| tests/test_coach_*.py, tests/coach_common.py, tests/fixtures/coach/ | 시험(합성) |
| data/release/enabled.json | 수정하지 않음. 코드는 읽기만 한다 |

흐름: 큐레이션 레코드(팀 작성 설명) → 켜진 청크에 연결된 것만(기존 점검 통과) → 목록(ReleaseManifest) → coach-release.v1 스냅샷 → WAS 가 읽음.
WAS 는 RAG 저장소의 스크립트나 enabled.json 을 읽지 않는다(기존 app/analysis/released.json 과 같은 방식).

## 2. 의존성·설치 (Leo)

- 패키지: malbom-coach-evidence 0.1.6, Python >=3.11 (WAS 는 3.12), 직접 의존성 langchain-core>=1.8.4,<2 (pydantic 은 그 의존성).
- 검증한 조합: Python 3.12.3, langchain-core 1.8.4, langgraph 1.0.10, langsmith 0.16.2 (Leo 의 requirements.txt 와 한 환경에 해석됨).
- 설치(절대 경로 불필요): RAG 체크아웃에서 pip install ./coach, 또는 휠 pip wheel ./coach -w dist 를 만들어 WAS 이미지에 넣는다.
  휠에 coach/src/malbom_coach_evidence/data/pilot/*.json 이 포함되는 것을 확인했다.
- WAS pyproject.toml 은 [tool.uv] package=false 이며 의존성 그룹을 쓴다. 제안: dependency-groups 에 coach = ["langchain-core>=1.8.4,<2", "langgraph==1.0.10", "langsmith>=0.3,<1", "malbom-coach-evidence"] 를 추가하고,
  malbom-coach-evidence 는 RAG 저장소 원격의 git 하위 디렉터리(#subdirectory=coach)나 사설 휠로 고정 버전을 지정한다. 형제 폴더 상대 경로(path = "../MalBom-rag/coach")는 로컬 개발에서만 쓴다. 원격 URL은 확인하지 못해 적지 않았다.
- overlay-leo 의 pyproject.toml 은 이미 langchain-core>=1,<2, langgraph>=1.0.10,<2, langsmith>=0.3,<1 을 주 의존성으로 둔다. 패키지는 langchain-core 하한만 1.8.4 로 더 높게 요구한다(해석기가 맞춘다).
- 분석(RAG) 서비스 컨테이너(app/analysis/rag.py)는 이 패키지가 필요 없다. 코치 그래프가 도는 프로세스에만 설치한다.

## 3. 가져오기 계약

    from malbom_coach_evidence import (retrieve_evidence, filter_citations, ApprovedEvidenceRetriever,
                                       load_release_snapshot, EvidenceDataError, PilotNotEnabled,
                                       OK, NO_EVIDENCE, INVALID_REQUEST)

- 가져오기만으로는 아무 파일도 읽지 않고 전역 상태도 없다. 파일럿 데이터는 명시적 호출로만 읽힌다.
- Leo 의 grace_bridge.py 는 수정하지 않아도 된다. grace_lookup(load_report, load_release, retrieve_evidence) 에 위 retrieve_evidence 를 그대로 넘긴다.
- Leo 의 test_grace.py 는 from evidence_retriever import ... 를 쓴다. 이름만 바꾸면 된다:
  from malbom_coach_evidence import EvidenceStore, ReleaseManifest, retrieve_evidence
  (바꾸지 않은 채 한 줄 shim "from malbom_coach_evidence.retriever import *" 로도 Leo 의 test_coach, test_grace 가 통과함을 확인했다.)
- load_release() 는 호출마다 새 (store, manifest) 를 돌려줘야 한다(응답 직전 재확인):

      # 내부 비공개 파일럿
      load_release = lambda: load_release_snapshot(open(SNAPSHOT_PATH, encoding="utf-8").read(), allow_internal_pilot=True)
      # 공개 단계(내보낸 스냅샷이 생긴 뒤)
      load_release = lambda: load_release_snapshot(open(SNAPSHOT_PATH, encoding="utf-8").read())

  SNAPSHOT_PATH 는 WAS 설정값이다(RAG 저장소 경로가 아님). 읽기/해석 실패는 모두 예외이므로 Leo 의 _approved 가 잡아 고정 카드로 간다.
  패키지에 포함된 파일럿 데이터를 바로 쓰려면 make_pilot_release_loader(allow_internal_pilot=True) 도 같은 모양(store, manifest)을 준다.

## 3a. Leo 오버레이(overlay-leo)의 실제 배선과의 관계

overlay-leo 는 조회기를 app/coach/evidence_retriever.py 로 복사해 쓰고, app/coach/evidence.py 의 load_release() 가 운영자가 마운트한 두 파일(COACH_EVIDENCE_FILE, COACH_RELEASE_FILE)을 호출마다 읽는다.
릴리스 파일은 public=false, scope="internal_pilot_only", 단계 "internal_pilot" 이어야 하고, 버전 없는 항목은 쓰지 않는다. 확인한 것(grace-e2e 의 LeoAsBuiltOverlay):

- 패키지의 data/pilot/evidence.json, release_internal.json 은 Leo 의 복사본으로 수정 없이 로드된다 (evidence.json 의 추가 키 chunk_id 와 release_internal.json 의 추가 키 decision 은 무시됨).
- Leo 의 복사본과 패키지 조회기는 정상·적대적 요청 13건에서 같은 status/인용/문장을 낸다(복사본 드리프트 감지용 차등 시험). 차이는 패키지의 발췌 상한 400자·인쇄 불가 문자 거부뿐이며 Leo 쪽 selector 규칙과 같다.
- Leo 의 그래프와 grace_bridge 로 같은 파일럿 사례가 같은 음절·인용·문장으로 나온다.
- evidence_for() 는 후보 인용을 매니페스트에서 만들고(citable + 문제 코드 일치) 치료사 승인 참조로 좁힌다. 따라서 매니페스트가 곧 마지막 게이트다. 매니페스트에는 점검을 통과한 항목만 둬야 한다.

선택지(PM/Leo 결정):
1. 현행 유지(마운트 파일): 위 두 파일을 `coach_evidence.py check` 가 통과한 체크아웃에서 가져와 마운트한다. 운영 중에는 출시 점검이 실행되지 않으므로 파일 무결성은 운영자 책임이다.
2. 권장(점검 결과를 그대로 운반): 복사본 대신 패키지를 의존성으로 쓰고 RAG 가 내보낸 스냅샷만 마운트한다. COACH_RELEASE_FILE 하나로 충분하고 COACH_EVIDENCE_FILE 은 불필요하다.

       # app/coach/evidence.py (제안 diff 요지)
       from malbom_coach_evidence import load_release_snapshot
       def load_release():
           settings = get_settings()
           if not settings.coach_release_file:
               return EvidenceStore([]), ReleaseManifest(frozenset())
           text = Path(settings.coach_release_file).read_text(encoding="utf-8")
           return load_release_snapshot(text, allow_internal_pilot=True)   # 파일럿 스냅샷일 때만 True. 공개 스냅샷에는 필요 없음

   pyproject.toml 에는 malbom-coach-evidence 한 줄만 더하면 된다(langchain-core/langgraph/langsmith 는 이미 있음). 이 경우 evidence_retriever.py 복사본은 삭제하고 import 를
   from malbom_coach_evidence import EvidenceStore, ReleaseManifest, retrieve_evidence 로 바꾼다. 두 가지를 섞어 쓰지 않는다(복사본과 패키지가 따로 진화하면 어긋난다).
   스냅샷 생성: python scripts/coach_evidence.py export --out coach-release.json --internal-pilot

## 4. 요청/응답 계약 (변경 없음, 확인함)

요청(서버가 만든 JSON, 클라이언트 값 불신): utterance_id, target_text(NFC), assessment_source="validated_comparison", assessment="difference",
approved_refs=[{target_char_index, target_syllable, problem_code}], approved_evidence=[{evidence_id, version}], question(선택·무시). 알 수 없는 키는 거부(INVALID_REQUEST).
출력: Document(page_content=승인 발췌, metadata={schema_version, citation_id, evidence_id, version, excerpt_id, citable, source_id, utterance_id, target_char_index, target_syllable, problem_code}).
status 가 ok 가 아니면 사유와 무관하게 동일한 고정 카드. reason 은 서버 로그용.

반환 조건(모두 충족): ① 치료사 검토된 확정 차이(validated_comparison + difference) ② 목록(출시 점검 통과)에 (id, version) ③ 레코드 citable 이 엄격한 true
④ 치료사 승인 집합에 정확히 같은 (id, version) ⑤ 승인된 문제 코드(+음절 제한)가 근거와 일치. 음소 단위 차이만으로는 요청 자체가 만들어지지 않는다(scripts/coach_evidence.build_request).

이번 통합에서 맞춘 것: 발췌 길이 상한 500 → 400(Leo selector.MAX_EXCERPT 와 동일), 인쇄 불가 문자(줄바꿈·탭) 포함 발췌는 로드 시 거부(기존에는 Leo 쪽에서 조용히 탈락).

## 5. 식별자 합의표 (Max · Grace · Leo · RAG)

| 의미 | Max 고정 카드 | Grace 조회 | Leo 그래프 | RAG 저장소 |
|---|---|---|---|---|
| 발화 | utterance_id | utterance_id (패턴 [A-Za-z0-9_-]{1,128}) | Scope.utterance_id | malbom_adapter 의 sample_id 와 같은 문자열 (segment_id = "<sample_id>-ev<NNN>" 에서 접두부) |
| 음절 위치 | target_char_index (NFC 코드포인트, 0 기반) | target_char_index | Scope.target_char_index | 없음 (어댑터의 char_range 는 비어 있음) |
| 음절 | target_syllable | target_syllable | Scope.target_syllable | 없음 |
| 판정 코드 | code: TARGET_MATCH / SYLLABLE_DIFFERENCE / REVIEW_REQUIRED | assessment: match / difference / uncertain | Share.assessment (= 카드 code) | 사용 안 함 |
| 문제 코드 | (사전은 Max 담당, 미확정) | problem_code ([A-Z][A-Z0-9_]{1,63}) | Scope.problem_code (WAS 치료사 승인에서 옴) | 파일럿 임시값 PILOT_NASALIZATION_18, PILOT_LIQUID_NASALIZATION_19 |
| 근거 | — | evidence_id, version | Citation.evidence_id, version | chunk_id (kornorms-pron-18:art18 …), rule_ids (SPR-18 …)는 RAG 내부 |
| 문장 | — | excerpt_id (예: e1), citation_id = "<id>@<ver>#<excerpt_id>" | Citation.sentence_id = excerpt_id | — |

판정 코드(카드)와 문제 코드는 이름 공간이 다르다. SYLLABLE_DIFFERENCE 를 문제 코드로 쓰면 근거가 없다(시험으로 고정). chunk_id/rule_ids 는 WAS·Web 으로 나가지 않는다.
시험: grace-e2e/test_grace_leo_max_e2e.py 가 세 초안의 실제 정규식·필드명·상한을 대조한다.

## 6. 출시 점검 보존과 명시적 파일럿

- 공개 단계(stage-1, stage-2): data/release/enabled.json 이 켠 청크 + release_tools.validate 통과 + 출처 정책 verbatim/paraphrase_only 인 것만. 현재 enabled.json 은 모두 비어 있어 공개 목록은 항상 비어 있고 결과는 항상 no_evidence 다. 점검 실패 시 목록을 만들지 않고 ValueError(닫힌 쪽).
- internal-test 단계는 공개 코치 목록으로 읽지 않는다.
- 내부 비공개 파일럿(국립국어원 표준 발음법 제18·19항): build_internal_pilot_release(allow_internal_pilot=True) 또는 파일럿 스냅샷 + allow_internal_pilot=True 로만 읽힌다. 환경 변수·기본값·가져오기 시 자동 로드 없음. 값이 정확히 True 가 아니면 PilotNotEnabled.
  파일럿은 기존 점검의 internal-test 단계(단계 결정 기록 + 출처별 위험 감수 기록)를 통과한다. 이용조건은 확정으로 표시하지 않았고(commercial_use=None) 청크는 draft 라서 stage-1/2 에는 켤 수 없음을 시험으로 고정했다.
- 공식 원문: 기관·문서·조항·URL·확인 시각·조항 SHA-256 은 data/pilot/sources.json. 인용은 조항 첫 문장 1개(300자 이하), 해설·더 알아보기·연혁·북한 규정·공식 예시 목록은 사용하지 않음. 재학습 권한 없음. 전문가 검수 전 라벨 "팀 작성 설명 · 전문가 검수 전"을 화면에 그대로 쓴다("검수 완료"로 표시하지 않는다).
- 운영 권장: WAS 설정에 파일럿 사용 여부 플래그를 두고 기본 꺼짐. 켜진 환경에서만 allow_internal_pilot=True 를 배선한다.

## 7. RAG 쪽 명령

    python scripts/coach_evidence.py check                          # 공개+파일럿 점검 (실패 시 종료 코드 1)
    python scripts/coach_evidence.py export --out coach-release.json [--stage stage-1 | --internal-pilot]
    python -m unittest discover -s tests -p "test_coach*.py"
    MALBOM_ONLINE_SOURCE_CHECK=1 python -m unittest tests.test_coach_pilot    # 공식 페이지 재대조

## 8. 한계 (정직하게)

- 코치용 공개 큐레이션 레코드(data/coach/evidence.json)는 아직 없다. 공개 목록은 비어 있고, 레코드는 청크가 reviewed 로 켜진 뒤에 추가한다.
- 실제 data/sources.json, data/chunks, data/rules/malbom-phone-map.json, docs/spr-mapping.md 는 이번 스냅샷에 없어 실제 파일로는 못 돌렸다(release_tools check, adapter selftest). 합성 목록과 파일럿 변환 결과로 같은 점검 코드를 돌렸다. 하위 규칙 ID(SPR-18-b1 등)는 실제 청크와 대조하지 못했다.
- 문제 코드는 Max 사전이 확정되기 전의 Grace 임시값이다. 사전이 오면 evidence.json 의 problem_codes 와 시험의 상수를 바꾼다. Leo 의 안내대로 신뢰된 워커가 coachComparison 의 차이 행에 problem_code 를 적어야 파일럿이 실제로 동작하며, 그 값은 이 임시 코드와 맞춰야 한다. 현재 WAS 의 기존 분석은 검증된 음절 차이/문제 코드를 내지 않아 실제 결과로는 이 경로가 열리지 않는다(HTTP-CONTRACT 참고).
- 팀 작성 설명은 전문가 검수 전이다. 모든 화면은 그 라벨을 유지해야 한다.
- 스냅샷의 digest 는 무결성 확인이지 서명이 아니다.
- 키워드/임베딩 검색, 순위화, 예외 판단은 없다(정확 일치 + 첫 발췌). 규칙 ID 추정도 하지 않는다.
- 분석 서비스의 기존 released.json(규칙 ID 키) 경로와 이 코치 경로는 별개다. 합칠지는 PM 결정.
- 인증·권한·공유·철회는 WAS 책임이다. 이 패키지는 그 결과(approved_*)를 받아 적용만 한다.
- **검수 전 조음 설명은 플래그로 끈다 (0.1.6).** `phone_context` 는 받침 ㄱ·ㄷ·ㅂ 이 빠진 사건에 환경 변수 `MALBOM_COACH_UNREVIEWED_NOTES=1` 일 때만 팀 작성 설명(`chunk_id` `malbom:pronunciation:8-coda-stop`, `kind` `articulation_note`, `source_id` `malbom-team-note`, 제목 "팀 작성 설명 · 전문가 검수 전")을 돌려주고, 이때 제8항 목록 대신 나간다. 값이 `1` 이 아니거나 없으면 이전과 똑같이 동작한다. 감수 전에는 켜지 않는다. 플래그는 `retrieve()` 에서만 읽고, `background`·`catalog`·`note`·`spelling` 은 플래그와 무관하게 이전과 같다. 설명은 150자 이하이고 특정 낱말을 넣지 않는다(WAS 카드 메시지 200자 제한). 운영 스택에서는 감수 통과 전까지 켜지 않고 팀 전용 환경에서만 켠다. `rag` 서비스는 운영과 같은 이미지를 쓰므로 이 변수 하나가 노출 스위치다. 켠 동안 만들어진 결과는 WAS DB 에 남으므로 켠 환경과 시점을 WAS 가 기록한다(제안). `articulation_note` 는 WAS 가 "different" 판정이 아니라 `hold` 로 다뤄야 하는 종류다.
