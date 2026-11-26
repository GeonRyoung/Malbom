"""Select a sentence and retrieve provisions for changes in its connected reading."""
import re
from collections import defaultdict

from .phone_context import spelling


_WORD = re.compile(r"[가-힣]+")
_QUOTES = re.compile(r'''["“‘']([^"”’'“‘]+)["”’']''')
_ALLOWED = re.compile(r"[가-힣\s,.!?…·]+")
_REQUEST = re.compile(
    r"\s*(?:(?:이|라는|이란)\s*문장(?:은|을|의)?\s*|(?:의\s*)?)"
    r"(?:어떻게\s*(?:읽|발음)|(?:표준\s*)?발음(?:을|이|은)?\s*(?:좀\s*)?(?:알려|뭐|궁금)|"
    r"소리\s*나는\s*대로\s*(?:읽|적)).*$"
)
_META = re.compile(
    r"발음|규칙|조항|받침.{0,10}(?:몇|종류|소리)|읽는\s*(?:방)?법|읽어야|소리\s*나는\s*대로|"
    r"어떻게.{0,12}(?:읽|말|소리)|(?:라는|이란)\s*(?:단어|낱말|표현)|말했|말한\s*게|제대로\s*말|"
    r"비음화|유음화|구개음화|연음|된소리"
)
_INTRO = re.compile(r"^(?:이\s*문장|다음\s*문장|어떻게\s*(?:읽|발음)|발음.{0,10}(?:알려|궁금))[^:：\n]*[:：\n]\s*")


def sentence_target(text, parts):
    quoted = _QUOTES.findall(text)
    if len(quoted) > 1:
        return None
    if quoted:
        target = quoted[0].strip()
    else:
        text = _INTRO.sub("", text)
        request = _REQUEST.search(text)
        target = text[:request.start()].rstrip(" ,") if request else text
        if request:
            target = re.sub(r"(요|다|자)(?:는|를|라고)$", r"\1", target)
        if _META.search(target):
            return None
    words = list(_WORD.finditer(target))
    if not words:
        return None
    tags = parts(target)
    last = words[-1]
    inflected = any("EF" in tag or "EC" in tag for pos, tag in tags.items()
                    if last.start() <= pos < last.end())
    if len(words) == 1:
        # A conjugated predicate can be a complete utterance on its own.
        # Leave nouns and dictionary headwords (including verbs ending in 다) to lookup.
        headword = last[0].endswith("다") and not (last[0].endswith("니다") or any("EP" in t for t in tags.values()))
        if inflected and not headword and not re.fullmatch(
            r"(?:알려|읽어|말해|보여|설명해)(?:줘|주세요)?[?!.]*", target
        ):
            return target
        return None
    if (quoted or not request or inflected
            or last[0].endswith(("요", "다", "자", "죠", "네", "어", "아", "니"))):
        return target
    return None


_SPLIT = dict(zip("ㄳㄵㄺㄻㄼㄽㄾㄿㅄ", ("ㄱㅆ", "ㄴㅈ", "ㄹㄱ", "ㄹㅁ", "ㄹㅂ", "ㄹㅆ", "ㄹㅌ", "ㄹㅍ", "ㅂㅆ")))
_NASAL = {**dict.fromkeys("ㄱㄲㅋㄳㄺ", "ㅇ"), **dict.fromkeys("ㄷㅅㅆㅈㅊㅌㅎ", "ㄴ"),
          **dict.fromkeys("ㅂㅍㄼㄿㅄ", "ㅁ")}
_TENSE = dict(zip("ㄱㄷㅂㅅㅈ", "ㄲㄸㅃㅆㅉ"))
_ASPIRATE = dict(zip("ㄱㄷㅈ", "ㅋㅌㅊ"))
_NEUTRAL = {**dict.fromkeys("ㄲㅋ", "ㄱ"), **dict.fromkeys("ㅅㅆㅈㅊㅌ", "ㄷ"), "ㅍ": "ㅂ"}


def _boundary(left, right, spoken_left, spoken_right, attached):
    """Confirm both the written environment and the observed output of a rule."""
    coda = spelling(left, 0)[1]
    onset = spelling(right, 0)[0]
    end = spelling(spoken_left, 0)[1]
    start = spelling(spoken_right, 0)[0]
    if onset == "ㅇ" and attached:
        if right == "이" and coda in "ㄷㅌ" and end == "·" and start == {"ㄷ": "ㅈ", "ㅌ": "ㅊ"}[coda]:
            return 17
        if coda in "ㅎㄶㅀ" and end == "·" and start == {"ㅎ": "ㅇ", "ㄶ": "ㄴ", "ㅀ": "ㄹ"}[coda]:
            return 12
        if _SPLIT.get(coda) == end + start:
            return 14
        if coda not in "·ㅇㅎ" and end == "·" and start == coda:
            return 13
    if onset in "ㄴㅁ" and start == onset and _NASAL.get(coda) == end:
        return 18
    if (coda + onset in ("ㄴㄹ", "ㄹㄴ")) and end + start == "ㄹㄹ":
        return 20
    if coda in "ㅎㄶㅀ" and end == {"ㅎ": "·", "ㄶ": "ㄴ", "ㅀ": "ㄹ"}[coda] and _ASPIRATE.get(onset) == start:
        return 12
    if coda in "ㄱㄲㅋㄳㄺㄷㅅㅆㅈㅊㅌㅂㅍㄼㄿㅄ" and end in "ㄱㄷㅂ" and _TENSE.get(onset) == start:
        return 23
    return None


def _phones(char):
    onset, coda = spelling(char, 0)
    return onset, (ord(char) - ord("가")) // 28 % 21, coda


def sentence_answer(target, read, tags, rule, lookup_forms):
    if not _ALLOWED.fullmatch(target):
        return "abstain", "sentence_script", "숫자나 기호, 외국어는 읽고 싶은 소리대로 한글로 적어 주세요."
    spoken = read(target)
    if not spoken:
        return "abstain", "reader_unavailable", "지금은 문장 발음을 계산할 수 없어요. 잠시 뒤 다시 시도해 주세요."
    message = [f"이어 읽으면 [{spoken.strip().rstrip('.!?…')}]처럼 소리 나요."]
    # Different token lengths or changed punctuation make positional evidence unreliable.
    words = list(_WORD.finditer(target))
    aligned = (len(target) == len(spoken) and _WORD.sub("_", target) == _WORD.sub("_", spoken)
               and [w.span() for w in words] == [w.span() for w in _WORD.finditer(spoken)])
    if not aligned:
        message.append("표기와 소리의 구간을 맞추기 어려워 문장 발음만 안내해요.")
        return "answer", "sentence_estimate", " ".join(message)

    positions = [i for word in words for i in range(*word.span())]
    changes = {(i, k) for i in positions for k, (a, b) in enumerate(zip(_phones(target[i]), _phones(spoken[i])))
               if a != b}
    verified = set()
    examples = defaultdict(list)
    word_at = {i: w for w in words for i in range(*w.span())}
    for left, right in zip(positions, positions[1:]):
        gap = target[left + 1:right]
        if gap and not gap.isspace():
            continue
        attached = not gap and tags.get(right, "").startswith(("J", "E", "XS"))
        article = _boundary(target[left], target[right], spoken[left], spoken[right], attached)
        if article is not None:
            phrase = target[word_at[left].start():word_at[right].end()]
            coda = spelling(target[left], 0)[1]
            onset = spelling(target[right], 0)[0]
            if article in (13, 14, 17):
                change = f"받침 {coda} → 뒤 음절 첫소리 [{spelling(spoken[right], 0)[0]}]"
            elif article == 18 or (article == 20 and coda == "ㄴ"):
                change = f"받침 {coda} → [{spelling(spoken[left], 0)[1]}]"
            elif article == 12:
                change = f"ㅎ이 든 받침과 뒤 음절 첫소리 {onset}의 결합"
            else:
                change = f"뒤 음절 첫소리 {onset} → [{spelling(spoken[right], 0)[0]}]"
            examples[article].append(f"‘{phrase}’에서 {change}")
            if article != 23:
                verified.add((left, 2))
            verified.add((right, 0))
    for i in positions:
        coda = spelling(target[i], 0)[1]
        rest = target[i + 1:].lstrip()
        next_onset = spelling(rest, 0)[0]
        if next_onset != "ㅇ" and _NEUTRAL.get(coda) == spelling(spoken[i], 0)[1]:
            examples[9].append(f"‘{word_at[i][0]}’에서 받침 {coda} → [{spelling(spoken[i], 0)[1]}]")
            verified.add((i, 2))

    citations = {}
    for article, examples_for_rule in examples.items():
        source = rule(article)
        snippets = list(dict.fromkeys(examples_for_rule))
        message.append(f"{', '.join(snippets[:3])}. {source.message} (제{article}항)")
        citation = source.citations[0]
        citations[citation["doc_id"]] = citation

    # A noun with an explicit particle also gives us an unambiguous dictionary lookup
    # span. In particular, don't cite a homographic song title for an inflected verb.
    for word in words:
        start, end = word.span()
        if not tags.get(start, "").startswith("NN"):
            continue
        if start == words[-1].start() and word[0].endswith(("요", "다", "죠")):
            continue
        end = next((i for i in range(start + 1, end) if tags.get(i, "").startswith("J")), end)
        term = target[start:end]
        ids = {(i, k) for i in range(start, end) for k in range(3)}
        if not ((changes - verified) & ids or (not changes and not citations)):
            continue
        reading = spoken[start:end]
        _, entries = lookup_forms(term)
        if len(entries) != 1:
            continue
        for _, variants, citation in entries:
            if any(reading == value.replace("ː", "") for value in variants):
                if len(citations) < 10:
                    citations[citation["doc_id"]] = citation
                    message.append(f"사전에 실린 ‘{term}’의 발음은 [{reading}]입니다.")
                    verified.update(ids)
                break

    if not changes:
        message.append("이 예시에서는 글자와 소리가 같은 순서로 이어져요.")
    elif missing := sorted(i for i, _ in changes - verified):
        remaining = list(dict.fromkeys(w[0] for w in words if any(w.start() <= i < w.end() for i in missing)))
        message.append(f"‘{'’, ‘'.join(remaining)}’의 추가 소리 변화는 자동 변환한 예시예요.")
    return "answer", "sentence", " ".join(message), tuple(citations.values())
