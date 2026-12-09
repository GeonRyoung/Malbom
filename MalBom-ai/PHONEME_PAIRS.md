# 전체 발화 정렬 v2

`scripts.contextual_pairs`는 최대 기준 512개·관측 512개를 정렬하고 모든 쌍을
RAG `/review`에 보낸다. 낱말 예시 검색은 없다. 실행은
`python -m scripts.contextual_service --rag http://127.0.0.1:8102`이며
WAS/RAG와 동일한 `MALBOM_ANALYSIS_TOKEN`이 필요하다.

직접 referencePhones/referenceContexts를 제공하거나, 확인된 한글 전사에서
위치를 계산한다. 전사 분해는 G2P가 아니다. 복합 받침 등 정보 손실이 있는
분해는 reliable=false로 표시해 판정을 보류한다. 영문·숫자 전사는 명시적인
기준 음소가 필요하다. 문장부호는 휴지, 공백 경계는 음향적 연결 여부 미확인으로
처리한다. 단어 경계를 이어 말한 것이 확인되면 referenceContexts에 word를 제공한다.

전사와 제공 기준 음소가 다르면 위치를 억지로 맞추지 않는다. 주어진 문맥이
없으면 경계·음절 위치는 unknown이다. 좌우 음소는 항상 기준 음소열에서 계산한다.
최적 편집 정렬이 복수이면 reliable=false로 표시한다. 관측값 자체를 수정하지 않는다.
referenceSource=none이면 목표를 생성하지 않고 관측마다 목표 없는 쌍을 만든다.

`python -m unittest discover -s tests -p test_contextual_pairs.py -q`
카메라 환경과 가중치 요건은 CAMERA_PIPELINE.md를 참고한다. 자동 전사/형태소
분석을 완료했다고 주장하지 않는다.
