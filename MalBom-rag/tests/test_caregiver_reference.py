import hashlib
import unicodedata

import pytest

from malbom_coach_evidence.caregiver_reference import CaregiverReference, load_real_docs


def test_default_does_not_load_sources(monkeypatch):
    def forbidden():
        raise AssertionError('default OFF must not load the corpus')
    monkeypatch.setattr('malbom_coach_evidence.caregiver_reference.load_real_docs', forbidden)
    for flag in (False, None, 'true', 1):
        res = CaregiverReference(enabled=flag).search('책을 읽다가 심리 발음이 뭐예요?')
        assert res.reason == 'disabled'
        assert res.public()['hits'] == []


def test_sources_are_real_and_traced():
    docs = load_real_docs()
    assert {d.section for d in docs} == {f'제{a}항' for a in (9, 11, 12, 13, 14, 17, 18, 19, 20, 23, 29, 30)}
    for doc in docs:
        assert not doc.fixture
        assert doc.expert_review == 'not_reviewed'
        assert dict(doc.rights) == dict(citation_internal_pilot=True, search_index_internal_pilot=True, retraining=False)
        assert doc.url_anchor.startswith(doc.url + '&regltn_no=')
        num, fragment = doc.url_anchor.split('regltn_no=')[1].split('#')
        assert fragment == 'a' + num
        assert hashlib.sha256(doc.quote.encode()).hexdigest() == doc.official_text_sha256


@pytest.mark.parametrize('text,section', [
    ('‘심리’ 발음을 알려 주세요?', '제19항'),
    ('그림책에서 옷은 어떻게 발음하나요?', '제9항'),
    ('책을 읽다가 ‘굳이’ 어떻게 읽어야 하나요?', '제17항'),
    ('‘놓고’ 왜 [노코]로 발음해요?', '제12항'),
    ('‘햇살’은 [핻쌀]과 [해쌀] 둘 다 맞나요?', '제30항'),
    ('‘값을’ 어떤 소리로 읽나요?', '제14항'),
])
def test_lookup(text, section):
    out = CaregiverReference(enabled=True).search(unicodedata.normalize('NFD', text)).public()
    assert out['status'] == 'answer'
    [hit] = out['hits']
    assert hit['citation']['section'] == section
    assert text not in str(out)


@pytest.mark.parametrize('text', [
    '‘국밥’ 어떻게 읽나요? 치료도 가능할까요?',
    '옷이 아니라 꽃을 어떻게 읽나요?',
    '꽃을 왜 [꼬틀]로 소리 나나요?',
    '‘깃발’은 [기빨]과 [기빨] 둘 다 맞나요?',
    '제18항으로 중증도를 알려 줘',
    '‘맑게’ 어떻게 읽어요?', '‘의사’ 어떻게 읽어요?', '국밥 어떻게 읽나요? 다시 말해요.',
    '옷 어떻게 읽나요?' + ' ' * 300,
    '', None,
])
def test_near_miss_abstains(text):
    assert CaregiverReference(enabled=True).search(text).public()['hits'] == []


@pytest.fixture
def public_dictionary():
    spellings = {
        "민들레": ["민들레"], "목요일": ["모교일"], "물병": ["물뼝"],
        "수박": ["수ː박"], "가지": ["가지", "가ː지"], "책": ["책"], "밥": ["밥"],
    }

    def lookup(word):
        if word not in spellings:
            return None
        entries = {
            str(i): {"lemma": word, "forms": [form],
                     "source": f"https://krdict.korean.go.kr/kor/dicSearch/SearchView?ParaWordNo={i}"}
            for i, form in enumerate(spellings[word], start=100)
        }
        return {"entries": entries}
    return CaregiverReference(dictionary_lookup=lookup)


@pytest.mark.parametrize("question,form", [
    ("민들레라는 단어가 나왔는데 어떻게 소리내서 읽지?", "민들레"),
    ("목요일 소리 나는 대로 적어 줄래?", "모교일"),
    ("냉장고에 있는 수박, 이거 발음 좀 알려줘", "수ː박"),
    ("책을 보다가 궁금해졌는데 물병은 소리 나는 대로 어떻게 말해?", "물뼝"),
])
def test_unseen_questions_search_dictionary(public_dictionary, question, form):
    response = public_dictionary.search(question).public()
    assert response["status"] == "answer"
    assert f"[{form}]" in response["message"]
    assert response["hits"][0]["citation"]["url_anchor"].endswith("=100")


def test_multiword_comparison_focuses_on_changed_word(public_dictionary):
    response = public_dictionary.search("물병 확인을 무병 확인이라고 읽으면 맞아요?").public()
    assert response["status"] == "answer"
    assert "[무병]" in response["message"] and "[물뼝]" in response["message"]
    assert "‘확인’" not in response["message"]
    assert "낱말별" in response["message"]


def test_different_senses_do_not_turn_length_into_error(public_dictionary):
    answer = public_dictionary.search("가지를 가지라고 말해도 돼요?").public()
    assert "[가ː지]" in answer["message"] and "목록에 있어요" in answer["message"]
    assert len(answer["hits"]) == 2


def test_ambiguous_particle_and_incomplete_phrase(public_dictionary):
    assert public_dictionary.search("책을 채글이라고 읽어도 돼요?").reason == "unclear_particle"
    assert public_dictionary.search("‘책’을 ‘채글’이라고 읽으면?").status == "answer"
    result = public_dictionary.search("밥 먹어요는 어떻게 발음해?").public()
    assert "[밥]" in result["message"] and "‘먹어요’" in result["message"]
    assert "확인할 수 없어요" in result["message"]


def test_unclear_unknown_and_rule_queries(public_dictionary):
    assert public_dictionary.search("무슨 발음인가요?").reason == "unclear_subject"
    for sentence in ("우리 아이 발음 어때요?", "우리 아이가 제대로 말했나요?", "이거 어떻게 발음하는지 알 수 있을까요?"):
        assert public_dictionary.search(sentence).status == "abstain"
    unknown = public_dictionary.search("‘물병받침대’는 어떻게 읽어?").public()
    assert unknown["status"] == "abstain" and "물병받침대" in unknown["message"]
    assert public_dictionary.search("비음화가 뭔가요?").public()["hits"][0]["citation"]["section"] == "제18항"
    assert public_dictionary.search("제18항만 보고 진단할 수 있어?").status == "abstain"


def test_sentence_uses_whole_reading_and_only_retrieves_supported_changes(monkeypatch):
    from malbom_coach_evidence import pronunciation_question

    monkeypatch.setattr(pronunciation_question, "_parts", lambda _: {0: "NNG", 1: "JKO", 4: "EF"})
    seen = []

    def read(text):
        seen.append(text)
        return "꼬츨 이거요"

    ref = CaregiverReference(dictionary_lookup=lambda _: None, sentence_reader=read)
    result = ref.search("‘꽃을 읽어요’는 어떻게 읽나요?").public()
    assert seen == ["꽃을 읽어요"]
    assert "[꼬츨 이거요]" in result["message"]
    assert "‘읽어요’의 추가 소리 변화는 자동 변환한 예시" in result["message"]
    assert [hit["citation"]["section"] for hit in result["hits"]] == ["제13항"]


def test_sentence_does_not_invent_evidence_for_unaligned_output():
    ref = CaregiverReference(dictionary_lookup=lambda _: None, sentence_reader=lambda _: "바뀐 길이")
    result = ref.search("‘봄이 찾아와요’").public()
    assert "[바뀐 길이]" in result["message"]
    assert result["hits"] == []
