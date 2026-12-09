"""Whole-turn intents for the already opted-in, verified caregiver word list."""

import re
from dataclasses import dataclass
from hmac import compare_digest
from time import time
from unicodedata import normalize

from app.coach import caregiver_practical as practical
from app.coach.scopes import handle

REF_PATTERN = r"^[0-4]\.[0-9]{1,11}\.[0-9a-f]{32}$"
REF_TTL = 300
CLARIFY_SOUND = "어느 발음을 들려주고 싶으세요? 공유된 낱말의 표준 발음을 다시 확인해 주세요."


@dataclass(frozen=True)
class Intent:
    kind: str
    word: str | None = None
    heard: str | None = None
    selector: str | None = None


# Selectors refer to the last answer's displayed pronunciation(s), not to a
# different card or learner. Word deixis always refers to the authorized card.
_WORD = r"(?:'(?P<quoted>[가-힣]{1,12})'|(?P<word>[가-힣]{1,12}))"
_DEICTIC = r"(?:그|이|카드의|공유된) (?:낱말|단어|말)|이걸|이게|그걸"
_SUBJECT = rf"(?:(?:{_DEICTIC})(?:은|는|을|를|이|가)?|{_WORD}(?:은|는|을|를|이|가)) "
_CHECK = re.compile(
    rf"(?:(?:그럼|그러면) )?(?:{_SUBJECT})?(?:읽을 때 )?"
    r"(?:표준 발음(?:으로는|으로|은|이) )?"
    r"(?:어떻게 (?:발음하는 게 맞나요|발음하면 (?:되나요|"
    r"돼요)|읽어요|읽나요|읽으면 (?:되나요|돼요))|"
    r"뭐예요|두 가지(?:예요|인가요)|(?:두 소리|두 발음|"
    r"둘) 다 (?:써도|말해도|들려줘도) (?:되나요|돼요))"
)
_VARIANT = re.compile(
    r"(?:(?:저는|제가) )?(?:'(?P<quote>[가-힣]{1,12})'|\[(?P<bracket>[가-힣]{1,12})\])"
    r"(?:(?:이?라고 (?:하는데|말하는데|읽는데)[,.]? )그것도|도) "
    r"(?:맞아요|맞나요|되나요|써도 되나요|표준(?: 발음)?(?:이에요|인가요|으로 봐요))"
)
# Restrict incidental scene text to a small neutral home framing; never echo it.
_SCENE = (
    r"(?:(?:아침에|저녁에|오늘|밥 먹을 때|커튼 (?:열면서|열 때)|"
    r"창밖을 보면서|그림을 보면서) ){0,2}"
)
_SELECTOR = r"(?P<selector>그|첫 번째|두 번째|앞에 나온|뒤에 나온) (?:발음|소리)(?:으로|로) "
_EXAMPLE = re.compile(
    rf"(?:(?:그럼|그러면) )?{_SCENE}(?:{_SELECTOR})?(?:집에서(?:는)? )?(?:제가 )?"
    rf"(?:{_SUBJECT})??(?:넣어서 |그 말로 )?"
    r"(?:어떤 (?:문장|말)을 (?:말해|들려) ?주면 (?:좋을까요|될까요)|"
    r"뭐라고 (?:해|말해|들려) ?주면 (?:좋을까요|될까요)|"
    r"(?:짧은 )?(?:예문|예|한마디)(?:을|를|만)? (?:하나 |예로 )?"
    r"(?:들려주고 싶어요|알려 ?주세요|들어 ?주세요|보여 ?주세요))"
)


def parse(question: str) -> Intent | None:
    if not 0 < len(question) <= 120 or not question.isprintable():
        return None
    q = normalize("NFC", question.strip()).translate(practical._QUOTES)
    if practical._CLINICAL.search(q):
        return None
    q = q.removesuffix("?").removesuffix(".")
    if m := _VARIANT.fullmatch(q):
        return Intent("check", heard=m["quote"] or m["bracket"])
    if m := _CHECK.fullmatch(q):
        # A bare “뭐예요?” does not establish a pronunciation intent.
        if q.endswith(("뭐예요", "두 가지예요", "두 가지인가요")) and "표준 발음" not in q:
            return None
        return Intent("check", m["quoted"] or m["word"])
    if m := _EXAMPLE.fullmatch(q):
        return Intent("example", m["quoted"] or m["word"], selector=m["selector"])
    return None


def issue(context: tuple[str, ...], focus: int) -> str:
    stamp = int(time())
    mac = handle("ordinary-pronunciation", *context, stamp, focus)
    return f"{focus}.{stamp}.{mac}"


def validate(ref: str | None, context: tuple[str, ...]) -> int | None:
    if ref is None or not re.fullmatch(REF_PATTERN, ref):
        return None
    idx, stamp, mac = ref.split(".")
    focus, started = int(idx), int(stamp)
    if not 0 <= int(time()) - started < REF_TTL:
        return None
    expected = handle("ordinary-pronunciation", *context, started, focus)
    return focus if compare_digest(expected, mac) else None


def render(intent: Intent, authorized_target: str | None, prior: int | None):
    if not authorized_target or (intent.word and intent.word != authorized_target):
        return {"status": "practical_clarify", "message": practical.CLARIFY}, 0
    # Reuse the approved forms and curated example, never derive phones from spelling.
    entry = practical._ENTRIES[authorized_target]
    output = practical.render((False, intent.word, intent.heard), authorized_target)
    explanation = output["message"].removesuffix(" " + entry.example)
    accepted = output["reportedVariantAccepted"]
    focus = entry.pronunciations.index(accepted) + 1 if accepted else 0
    if intent.heard and not accepted:
        explanation = "말씀하신 소리는 표준 발음 목록에 없어요. " + explanation
    if intent.kind == "check":
        output["message"] = explanation
    elif intent.selector:
        if intent.selector == "그":
            selected = (
                1
                if len(entry.pronunciations) == 1
                else (prior - 2 if prior and prior > 2 else prior or 0)
            )
        elif prior is None or prior > 2:
            selected = 0
        else:
            selected = 1 if intent.selector in {"첫 번째", "앞에 나온"} else 2
        if not 0 < selected <= len(entry.pronunciations):
            return {"status": "practical_clarify", "message": CLARIFY_SOUND}, 0
        # 0..2 describe a displayed ordered list (0 = no singled-out sound).
        # 3..4 are a single focused sound; a later ordinal needs a new list.
        focus = selected + 2
        phone = entry.pronunciations[selected - 1]
        output["message"] = f"[{phone}]로 들려주셔도 돼요. {entry.example}"
    return output, focus
