"""Caregiver questions over public dictionary records and eligible pronunciation references."""
import re
import time
import unicodedata
from pathlib import Path

from .general_search import MAX_QUESTION_CHARS, GeneralSearch, SearchConfig, SearchResult, load_pilot_reference_docs
from .pronunciation_question import dictionary_question, rule_answer

# Small vocabulary curated from the evidence explanations, not evaluated question text.
# Unknown word forms, rule interactions and exceptions have no inferred aliases.
_WORDS = {
    9: '옷 꽃', 11: '닭', 12: '놓고 쌓지', 13: '옷이 꽃을',
    14: '넋이 값을', 17: '굳이 밭이', 18: '학문 꽃나무 앞날 입니다',
    19: '심리 종로 정리', 20: '신라 칼날', 23: '국밥 닭장',
    29: '꽃잎 색연필', 30: '깃발 햇살',
}
_SECTIONS = frozenset(_WORDS)
_ARTICLE = {word: n for n, words in _WORDS.items() for word in words.split()}
_PHONES = {
    '옷': {'옫'}, '꽃': {'꼳'}, '닭': {'닥'}, '놓고': {'노코'}, '쌓지': {'싸치'},
    '옷이': {'오시'}, '꽃을': {'꼬츨'}, '넋이': {'넉씨'}, '값을': {'갑쓸'},
    '굳이': {'구지'}, '밭이': {'바치'}, '학문': {'항문'}, '꽃나무': {'꼰나무'},
    '앞날': {'암날'}, '입니다': {'임니다'}, '심리': {'심니'}, '종로': {'종노'},
    '정리': {'정니'}, '신라': {'실라'}, '칼날': {'칼랄'}, '국밥': {'국빱'},
    '닭장': {'닥짱'}, '꽃잎': {'꼰닙'}, '색연필': {'생년필'},
    '깃발': {'기빨', '긷빨'}, '햇살': {'해쌀', '핻쌀'},
}
_QUOTED = r'[‘“\'\"](?P<word>[가-힣]{1,12})[’”\'\"]'
_BARE = '(?P<word>' + '|'.join(sorted(_ARTICLE, key=lambda s: (-len(s), s))) + ')'
_PREFIX = r'(?:그림책에서\s+|책을\s+읽다가\s+|표준\s*발음으로\s+)?'
_LOOKUP = (r'(?:어떻게\s*(?:읽|발음하|소리\s*내)(?:나요|어요|어야\s*하나요|는\s*게\s*맞나요|면\s*되나요)|'
           r'(?:표준\s*)?발음(?:이|은|을)?\s*(?:뭐예요|뭔가요|알려\s*주세요|는요)|'
           r'(?:읽을\s*때\s*)?어떤\s*소리(?:가\s*나나요|로\s*읽나요)|'
           r'혼자\s*읽을\s*때\s*표준\s*발음은요|소리로\s*읽으면\s*어떻게\s*들려요)')
_VALUE = r'\[(?P<phone>[가-힣]{1,12})\]'
_EXPLAIN = (r'(?:왜\s*' + _VALUE + r'(?:로|으로)\s*(?:들려요|소리\s*나요|읽어요|발음해요)|'
            r'(?:이|가)\s*' + _VALUE.replace('?P<phone>', '?P<phone2>') +
            r'(?:이라고|라고|로|으로)\s*(?:하는\s*이유를\s*(?:쉽게\s*)?설명해\s*주세요|읽는\s*이유가\s*뭐예요|발음하는\s*이유는요))')
_END = r'\s*[?!.。？]?'
_PARTICLE = r'(?:은|는|을|를|이|가)?\s+'
_REQUESTS = tuple(
    re.compile(_PREFIX + word + tail + _END)
    for word in (_QUOTED, _BARE)
    for tail in (_PARTICLE + _LOOKUP, r'\s+' + _EXPLAIN, _EXPLAIN)
)
_TWO_FORMS = re.compile(_PREFIX + _QUOTED + r'(?:은|는)\s+' + _VALUE +
                        r'(?:과|와)\s*\[(?P<other>[가-힣]{1,12})\]\s*둘\s*다\s*(?:괜찮은가요|맞나요)' + _END)


def _target(question):
    both = _TWO_FORMS.fullmatch(question)
    if both:
        word = both['word']
        observed = {both['phone'], both['other']}
        return word if len(observed) == 2 and observed == _PHONES.get(word) else None
    for pattern in _REQUESTS:
        m = pattern.fullmatch(question)
        if not m:
            continue
        word = m['word']
        if word not in _ARTICLE:
            continue
        phone = m.groupdict().get('phone') or m.groupdict().get('phone2')
        if phone is None or phone in _PHONES[word]:
            return word
    return None


def load_real_docs():
    directory = Path(__file__).with_name('data') / 'real_public'
    return load_pilot_reference_docs(str(directory), allow_internal_pilot=True)


class CaregiverReference:
    def __init__(self, *, enabled=False, dictionary_lookup=None, sentence_reader=None):
        self._index = None
        self._dictionary_lookup = dictionary_lookup
        self._sentence_reader = sentence_reader
        if enabled is True:
            docs = load_real_docs()
            expected = {(f'KORNORMS-PRON-{n:02d}', f'제{n}항') for n in _SECTIONS}
            if len(docs) != len(expected) or {(d.doc_id, d.section) for d in docs} != expected:
                raise ValueError('restricted public reference requires the 12 frozen provisions')
            self._index = GeneralSearch(docs, config=SearchConfig(top_k=2, keyword_threshold=.26,
                                                                  keyword_margin=.05))

    def search_clause(self, section: int):
        """Lookup after the caller has matched an entire explicit clause request."""
        if self._index is not None and type(section) is int and section in _SECTIONS:
            return self._index.search(f'제{section}항', mode='exact')
        if self._dictionary_lookup is not None and type(section) is int:
            if answer := rule_answer('', article=section):
                return answer
        reason = 'disabled' if self._index is None and self._dictionary_lookup is None else 'unsupported_clause'
        return SearchResult('abstain', 'exact', reason=reason)

    def search(self, question):
        start = time.perf_counter()
        reason = 'disabled' if self._index is None else 'unsupported_question'
        if isinstance(question, str) and len(question) <= MAX_QUESTION_CHARS:
            text = unicodedata.normalize('NFC', question).strip()
            lexical = None
            if self._dictionary_lookup is not None:
                lexical = dictionary_question(text, self._dictionary_lookup, self._sentence_reader)
                if lexical.status == 'answer' or lexical.reason == 'outside_pronunciation':
                    return lexical
            target = _target(text) if self._index is not None else None
            if target is not None:
                src = self.search_clause(_ARTICLE[target])
                return SearchResult(src.status, 'caregiver', src.hits, src.reason, src.degraded,
                                    (time.perf_counter() - start) * 1000, src.ranked)
            if lexical:
                if self._index is not None and lexical.reason == 'rule_not_found':
                    result = self._index.search(text, mode='keyword')
                    if result.status == 'answer':
                        return result
                return lexical
        return SearchResult('abstain', 'caregiver', reason=reason,
                            latency_ms=(time.perf_counter() - start) * 1000)
