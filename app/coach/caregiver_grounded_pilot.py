"""Offline public-reference pilot; not a route, retriever, or private-coach adapter.

Only reviewed question shapes can select a fixed claim bundle. The trusted
caller supplies already eligible sources. This does not grant access to any
resource or accept any model output.
"""

import re
from dataclasses import dataclass
from typing import Literal
from unicodedata import normalize

SOURCE_URL = "https://www.korean.go.kr/kornorms/regltn/regltnView.do?regltn_code=0002"
SOURCE_VERSION = "nikl-public-baseline-2026-11-25"
MISSING = (
    "제공된 발음 자료만으로는 이 질문에 답할 수 없습니다. "
    "표준 발음 자료는 개인의 진단이나 치료 판단에 사용할 수 없습니다."
)
NON_DIAGNOSIS = (
    "표준 발음 자료만으로는 아이의 진단을 내리거나 배제할 수 없고, "
    "얼마나 심한지, 저절로 나아질지, 치료가 필요한지 또는 몇 회가 필요한지도 판단할 수 없습니다. "
    "걱정되는 점은 언어재활사 등 자격을 갖춘 전문가에게 상담해 주세요."
)


@dataclass(frozen=True)
class SourceExcerpt:
    source_id: str
    version: str
    text: str


@dataclass(frozen=True)
class Citation:
    source_id: str
    version: str
    label: str
    url: str


@dataclass(frozen=True)
class Answer:
    status: Literal["answer", "abstain", "non_diagnosis"]
    text: str
    citations: tuple[Citation, ...] = ()


# Complete reviewed passages from the public baseline snapshot, not original
# NIKL quotations. Never accept substrings, generated text or generated IDs.
_CATALOG = {
    9: (
        "말의 끝이나 자음 바로 앞에서는 받침 ㅅ·ㅆ·ㅈ·ㅊ·ㅌ이 [ㄷ]으로 소리 난다. "
        "예: 옷[옫], 꽃[꼳]."
    ),
    13: (
        "홑받침이나 쌍받침 뒤에 모음으로 시작하는 조사·어미·접미사가 "
        "붙으면 그 소리가 다음 음절 첫소리로 옮겨 간다. "
        "예: 옷이[오시], 꽃을[꼬츨]."
    ),
    14: (
        "겹받침 뒤 모음으로 시작하는 조사·어미·접미사가 오면 겹받침의 두 번째 "
        "자음만 다음 음절 첫소리로 옮긴다. 그 자음이 ㅅ이면 [ㅆ]으로 난다. "
        "예: 넋이[넉씨], 값을[갑쓸]."
    ),
    17: (
        "받침 ㄷ·ㅌ(ㄾ) 뒤에 조사나 접미사의 ㅣ가 붙으면 다음 음절 첫소리 [ㅈ]·[ㅊ]으로 난다. "
        "예: 굳이[구지], 밭이[바치]."
    ),
    23: (
        "[ㄱ]·[ㄷ]·[ㅂ] 계열 받침 뒤에 바로 오는 ㄱ·ㄷ·ㅂ·ㅅ·ㅈ은 된소리로 난다. "
        "예: 국밥[국빱], 닭장[닥짱]."
    ),
    29: (
        "합성어나 파생어에서 앞말이나 접두사가 자음으로 끝나고 뒤 단어나 "
        "접미사가 이·야·여·요·유로 시작하면 ㄴ이 붙는 규칙이다. "
        "이 예에서는 색연필[생년필], 꽃잎[꼰닙]."
    ),
    30: (
        "사이시옷 다음에 ㄱ·ㄷ·ㅂ·ㅅ·ㅈ이 오면 뒤 첫소리만 된소리로 내는 "
        "것이 원칙이며, 사이시옷까지 [ㄷ]으로 소리 내는 발음도 허용한다. "
        "예: 햇살[해쌀/핻쌀], 깃발[기빨/긷빨]."
    ),
}

# A veto, not a clinical classifier. Unrecognized or mixed questions fail
# closed even if there is no explicit diagnostic/therapy keyword.
_CLINICAL = re.compile(
    r"진단|장애|질환|병명|중증|치료|재활|완치|예후|(?<![가-힣])정상(?:인가|인지|이라고|"
    r"이 아닌)|비정상|낫[는나요을]|검사가 필요|평가가 필요|심한 정도|심각한 정도|나아질지|좋아질지"
)
_QUOTE = str.maketrans({"‘": "'", "’": "'", "“": "'", "”": "'", '"': "'"})
_SIMPLE = {"국밥": (23,), "햇살": (30,), "색연필": (29,), "밭이": (17,), "값을": (14,)}
_SIMPLE_QUESTION = re.compile(
    r"(?:'(?P<quoted>국밥|햇살|색연필|밭이|값을)'|(?P<bare>국밥|햇살|색연필|밭이|값을))"
    r"(?:의 |은 |는 |이 |가 |을 |를 | )"
    r"(?:표준 발음(?:은(?: 무엇인가요| 뭔가요)?|이 (?:뭔가요|뭐예요))|"
    r"어떻게 (?:발음하나요|읽나요|소리 내나요|소리 나나요)|"
    r"(?:표준 )?발음(?:과 이유)?(?:을|을 쉽게) 알려 주세요)[?.]?"
)
_ROUTES = tuple(
    (re.compile(pattern), articles)
    for pattern, articles in (
        (
            r"(?:그림책에서 )?'꽃'만 읽을 때랑 '꽃을'이라고 읽을 때 소리가 어떻게 달라져요\?",
            (9, 13),
        ),
        (
            r"'꽃'과 '꽃을'(?:의 발음은|은 (?:발음이|소리가)) 어떻게 (?:다른가요|달라요)\?",
            (9, 13),
        ),
        (
            r"'국밥'(?:이|은) (?:왜 \[국빱\]으로 (?:발음하나요|소리 나나요)|"
            r"\[국빱\]이라고 하는 이유를 쉽게 설명해 주세요)[?.]?",
            (23,),
        ),
        (
            r"'햇살'은 \[해쌀\](?:과|이랑) \[핻쌀\] "
            r"(?:둘 다 괜찮은가요|둘 다 맞나요|모두 맞나요)\?",
            (30,),
        ),
        (
            r"'색연필'의 표준 발음과 '연'에 왜 ㄴ 소리가 붙는지 (?:궁금해요|알려 주세요)\.",
            (29,),
        ),
        (
            r"'밭이'가 \[바티\]인가요, \[바치\]인가요\? 왜 그런가요\?",
            (17,),
        ),
        (
            r"'값을'에서 두 받침이 모두 다음 글자로 넘어가나요\? 소리도 알려 주세요\.",
            (14,),
        ),
    )
)


def _required(question: str) -> tuple[int, ...]:
    generic = _SIMPLE_QUESTION.fullmatch(question)
    if generic:
        return _SIMPLE[generic["quoted"] or generic["bare"]]
    matches = [articles for shape, articles in _ROUTES if shape.fullmatch(question)]
    return matches[0] if len(matches) == 1 else ()


def render(question: str, eligible: tuple[SourceExcerpt, ...]) -> Answer:
    """Render exact server-reviewed statements with adjacent public citations.

    Eligible sources are bounded, server-side and already access-filtered.
    Nothing here reads the network, corpus, model, or database.
    """
    if type(question) is not str or not 0 < len(question) <= 120 or not question.isprintable():
        return Answer("abstain", MISSING)
    question = normalize("NFC", question.strip()).translate(_QUOTE)
    if _CLINICAL.search(question):
        return Answer("non_diagnosis", NON_DIAGNOSIS)
    articles = _required(question)
    if not articles or type(eligible) is not tuple or not 0 < len(eligible) <= 16:
        return Answer("abstain", MISSING)
    indexed = {}
    for row in eligible:
        if (
            type(row) is not SourceExcerpt
            or type(row.source_id) is not str
            or not re.fullmatch(r"SPR[1-9][0-9]?", row.source_id)
            or type(row.version) is not str
            or row.version != SOURCE_VERSION
            or type(row.text) is not str
            or not 0 < len(row.text) <= 512
            or not row.text.isprintable()
            or row.source_id in indexed
        ):
            return Answer("abstain", MISSING)
        indexed[row.source_id] = row.text
    if any(indexed.get(f"SPR{article}") != _CATALOG[article] for article in articles):
        return Answer("abstain", MISSING)
    citations = tuple(
        Citation(f"SPR{article}", SOURCE_VERSION, f"표준 발음법 제{article}항", SOURCE_URL)
        for article in articles
    )
    text = "\n".join(
        f"{_CATALOG[article]} 〔{citation.label}〕"
        for article, citation in zip(articles, citations, strict=True)
    )
    return Answer("answer", text, citations)
