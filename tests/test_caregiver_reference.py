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
