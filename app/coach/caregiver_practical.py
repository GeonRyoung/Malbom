"""Narrow, deterministic caregiver-modeling pilot (not ASR or treatment)."""

import re
from dataclasses import dataclass
from unicodedata import normalize

VERSION = "nikl-practical-2026-11-25-v1"
URL = "https://www.korean.go.kr/kornorms/regltn/regltnView.do?regltn_code=0002"
CLARIFY = "어떤 낱말을 들려주고 싶으세요? 치료사가 공유한 연습 낱말 하나를 확인해 주세요."


@dataclass(frozen=True)
class Entry:
    pronunciations: tuple[str, ...]
    article: int
    example: str


# Only explicitly attested forms, not automatic applications of the rule.
# Source: NIKL 표준 발음법, as checked in public-verification.md of baseline eval.
_ENTRIES = {
    "국밥": Entry(("국빱",), 23, "밥 먹을 때 ‘국밥 먹을까?’라고 말해 보세요."),
    "햇살": Entry(("해쌀", "핻쌀"), 30, "창밖을 보며 ‘햇살 좋다’라고 말해 보세요."),
    "깃발": Entry(("기빨", "긷빨"), 30, "그림을 보며 ‘깃발 보여?’라고 말해 보세요."),
    "밭이": Entry(("바치",), 17, "그림을 보며 ‘밭이 보이네’라고 말해 보세요."),
    "꽃을": Entry(("꼬츨",), 13, "그림을 보며 ‘꽃을 볼까?’라고 말해 보세요."),
    "값을": Entry(("갑쓸",), 14, "장 보면서 ‘값을 볼까?’라고 말해 보세요."),
}
# Match a whole modeling turn, not a keyword inside a clinical/mixed request.
# One spelling slot and one bracketed caregiver report at most; nothing echoed.
_QUOTES = str.maketrans({"‘": "'", "’": "'", "“": "'", "”": "'", '"': "'"})
_SAY = (
    r"(?:(?:아까 |지금 )?(?:아이(?:가| 입에서는)|애가|저렇게|그렇게|이렇게) )?"
    r"(?:'?(?P<word>[가-힣]{1,12})'?(?:을|를|은|는) )?"
    r"(?:(?:\[(?P<heard>[가-힣]{1,12})\]|'?(?P<bare>[가-힣]{1,12})'?)"
    r"(?:이라고|라고|으로|로) )?"
    r"(?:했어요[.!]? |했는데[,.]? |읽었어요[.!]? |읽었는데[,.]? |"
    r"들렸어요[.!]? |들렸는데[,.]? |말했어요[.!]? |말했는데[,.]? |발음했는데[,.]? )"
)
_ASK = (
    r"(?:집에서(?:는)? )?(?:제가 |저는 )?(?:집에서(?:는)? )?"
    r"(?:어떻게|뭐라고|어떤 소리를) "
    r"(?:(?:들려주|들려 주|말해 주|말해주)"
    r"(?:면 (?:될까요|되죠|돼요|좋을까요|좋을지 알려 주세요)|죠|나요))"
)
_TURN = re.compile(rf"(?:{_SAY})?{_ASK}[?.]?")
_TWO = re.compile(rf"'?([가-힣]{{1,12}})'?(?:이랑|하고|와|과) '?([가-힣]{{1,12}})'? 둘 다 {_ASK}[?.]?")
# Explicit one-target questions only. Match the entire turn: no arbitrary lead-in,
# multi-target comparison, or suffix that could change the scope of a yes/no answer.
_WORD = r"(?P<wq>'?)(?P<word>[가-힣]{1,12})(?P=wq)"
_SOUND = r"(?:\[(?P<phones>[가-힣]{1,12})\]|(?P<sq>'?)(?P<sound>[가-힣]{1,12})(?P=sq))"
_PERMISSION = (
    r"(?:읽어(?: ?줘)?도|말해(?: ?줘)?도|소리 ?내도) "
    r"(?:될까요|되나요|돼요|괜찮나요|괜찮을까요)"
)
_PERMISSION_TURNS = (
    re.compile(
        rf"{_WORD}(?:을|를|은|는) {_SOUND}(?:으로|로) {_PERMISSION}(?:\? 집에서요)?[?.]?"
    ),
    # One fixed sentence-final particle, not an inferred target from the sound.
    re.compile(rf"{_SOUND}(?:으로|로) {_PERMISSION}\? {_WORD}이요[?.]?"),
)
_STANDARD_CHECK = re.compile(
    rf"{_WORD}(?:을|를|은|는) {_SOUND}(?:이라고|라고) (?:하던데|했는데|읽었는데|말했는데)[,.]? "
    r"(?:표준 발음이 맞나요|맞는 발음인가요|표준 발음인가요)[?.]?"
)
_EXAMPLE_ASK = (
    r"(?:아이(?:한테|에게) )?"
    r"(?:짧게 뭐라고 (?:말해 주면|들려주면) 좋을까요|"
    r"(?:짧은 )?예문 (?:하나(?:만)? )?(?:말해 주세요|알려 주세요|들려주세요))[?.]?"
)
_WORD_EXAMPLE = re.compile(rf"{_WORD}(?:을 넣어서|를 넣어서|으로|로) {_EXAMPLE_ASK}")
_CONTEXT_EXAMPLE = re.compile(rf"이 (?:낱말|단어)로 {_EXAMPLE_ASK}")

# Extra defensive veto; unsupported questions still fail closed at fullmatch.
_CLINICAL = re.compile(
    r"진단|장애|질환|치료|재활|교정|고쳐|훈련|병원|정상|완치|예후|검사|하루에|몇 번"
)


def supported_target(target: str) -> bool:
    return type(target) is str and target in _ENTRIES


def parse(question: str):
    if type(question) is not str or not 0 < len(question) <= 120 or not question.isprintable():
        return None
    question = normalize("NFC", question.strip()).translate(_QUOTES)
    if _CLINICAL.search(question):
        return None
    if _TWO.fullmatch(question):
        return True, None, None  # reply with a neutral single-target clarification
    for pattern in (*_PERMISSION_TURNS, _STANDARD_CHECK):
        match = pattern.fullmatch(question)
        if match:
            return False, match["word"], match["phones"] or match["sound"]
    if _CONTEXT_EXAMPLE.fullmatch(question):
        return False, None, None
    match = _WORD_EXAMPLE.fullmatch(question)
    if match:
        return False, match["word"], None
    match = _TURN.fullmatch(question)
    if not match:
        return None
    # A bare / quoted “X라고” with no separately specified spelling is ambiguous:
    # X could name a different word, not just symbolize the reported sound.
    if match["bare"] and not match["word"]:
        return True, None, None
    return False, match["word"], match["heard"] or match["bare"]


def render(turn, authorized_target: str | None):
    ambiguous, word, heard = turn
    if ambiguous or not supported_target(authorized_target) or (word and word != authorized_target):
        return {"status": "practical_clarify", "message": CLARIFY}
    entry = _ENTRIES[authorized_target]
    phones = "과 ".join(f"[{p}]" for p in entry.pronunciations)
    accepted = heard if heard in entry.pronunciations else None
    if len(entry.pronunciations) == 2:
        explanation = f"‘{authorized_target}’은 {phones} 둘 다 표준 발음이에요."
    else:
        explanation = f"‘{authorized_target}’의 표준 발음은 {phones}입니다."
    if accepted:
        if len(entry.pronunciations) == 2:
            explanation += f" 말씀하신 [{accepted}] 그대로 들려주셔도 돼요."
        else:
            explanation += " 말씀하신 소리 그대로 들려주셔도 돼요."
    return {
        "status": "practical_model",
        "message": f"{explanation} {entry.example}",
        "target": authorized_target,
        "pronunciations": list(entry.pronunciations),
        "reportedVariantAccepted": accepted,
        "citation": {
            "sourceId": f"SPR{entry.article}",
            "label": f"국립국어원 표준 발음법 제{entry.article}항",
            "url": URL,
            "version": VERSION,
        },
    }
