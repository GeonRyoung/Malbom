음소 인벤토리·비교와 허용 발음 로직은 MoMuSE-AI/Malbom-ai 426902d의 g2pk2 실험에서 가져왔다. lexicon.json은 국립국어원 한국어기초사전 파생 자료이며 CC BY-SA 2.0 KR을 적용한다. https://creativecommons.org/licenses/by-sa/2.0/kr/ · https://github.com/spellcheck-ko/korean-dict-nikl-krdict/tree/e7249562dca526461a347eb2cc5a2e67a17c4488

released.json은 MalBom-rag 64bde78에서 stage-1 make_context와 build_bundle을 통과한 규칙별 evidence 목록이다. 현재 0건이다.

음소 문맥 검색은 RAG 패키지의 `data/context/pronunciation.json`을 사용한다. 목표·인식 음소, 이웃 음소, 음절 표기를 희소 벡터로 표현해 후보를 정렬하고 조건이 모두 맞는 규칙을 해당 구간에 연결한다. 표준 발음법 제18·20·23항은 해당 음운 변동의 근거로 쓴다. 제8항은 받침 소리의 종류를 설명하며, 단독으로 생략이나 삽입을 판정하는 데 쓰지 않는다. [국립국어원 표준 발음법](https://www.korean.go.kr/front/page/pageView.do?mn_id=72&page_id=P000102)

허용 발음은 낱말별로 확인한다. 모델 출력이 허용 후보와 일치하고 해당 후보의 출처까지 확인되면 한국어기초사전 표제어 링크 또는 표준 발음법 제5항(조사 ‘의’)·제15항(‘맛있다’, ‘멋있다’)을 연결한다. 사전 항목은 뜻 구분이 모호하지 않고 문장에서 선택한 발음이 사전 발음에 포함될 때 사용한다. 연습 결과의 `practiceNotes[].evidenceIds`는 같은 분석의 `evidence[].chunk_id`를 가리킨다.

보호자 발음 검색용 `app/coach/krdict-pronunciations.json.gz`는 국립국어원 한국어기초사전 2019년 XML 배포본에서 발음이 명시된 표제어·활용형, 장음 표시, 품사, 원어, 발음이 다른 동음이의어의 첫 번째 뜻풀이, 항목 식별자를 추출한 파생 자료다. 각 답변의 항목 식별자는 한국어기초사전 원문에 연결된다. [배포본 e724956](https://github.com/spellcheck-ko/korean-dict-nikl-krdict/tree/e7249562dca526461a347eb2cc5a2e67a17c4488) · [저작자표시-동일조건변경허락 2.0 대한민국](https://creativecommons.org/licenses/by-sa/2.0/kr/). 같은 스냅샷에서 `python scripts/build_pronunciation_dictionary.py <XML 디렉터리>`로 다시 생성한다.
