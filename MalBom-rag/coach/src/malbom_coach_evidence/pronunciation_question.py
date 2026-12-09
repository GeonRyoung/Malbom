"""Resolve caregiver questions against cited Korean dictionary entries and public rule notes."""
from __future__ import annotations

import re
import threading
from dataclasses import dataclass
from functools import cache
from types import SimpleNamespace

from .general_search import LexicalIndex, SCHEMA_VERSION, tokens
from .phone_context import catalog, note
from .sentence_pronunciation import sentence_answer, sentence_target


@dataclass(frozen=True)
class Answer:
    status: str
    reason: str
    message: str
    citations: tuple = ()

    def public(self):
        return {
            "schema": SCHEMA_VERSION, "status": self.status, "message": self.message,
            "hits": [{"rank": i, "citation": citation}
                     for i, citation in enumerate(self.citations, start=1)],
        }


_QUOTED = re.compile(r"""['"‘“\[]([가-힣ː]+(?:\s+[가-힣ː]+)*)['"’”\]]""")
_TOKEN = re.compile(r"[가-힣ː]+")
_CLINICAL = re.compile(r"진단|중증도|장애인가|치료|교정|병원.{0,6}(?:가야|갈까|보내)|질환인가")
_CASE = re.compile(r"(.+?)(?:이라는|라는|에서의|의|은|는|을|를|이|가)$")
_SPEECH = re.compile(r"발음|읽|소리|들려|들리|말하|말해|말했")
_FILLER = re.compile(
    r"^(?:어떻|어떡|어떤|어찌|어케|읽|발음|소리|표준|정확|올바|궁금|알려|"
    r"부탁|맞는|맞아|맞나|틀린|자연스|나는|되는|되나|해야|적힌|들리|들려|"
    r"해요|해줘|해주세요|방법|글자|단어|낱말|말씀|혹시|제발|대체|뭔|뭐)"
)
_PRONOUNS = frozenset("이거 그거 이걸 그걸 이건 그건 이것 그게 이게 좀 잘 꼭 대로".split())
_NAMED = re.compile(r"(?<![가-힣])([가-힣]+?)(?:이라는|라는|이란|란)\s*(?:낱말|말|표현|단어|글자)")
_SAY_AS = re.compile(
    r"(?:이라고|라고|으로|로)(?=\s*(?:읽|발음|말|들|소리|하|해|했|한|불|부르|"
    r"나는|나는데|하면|하는|바꿔|적|써|들었))"
)
_OBJECT = re.compile(r"(?<=[가-힣’”'\"\]])(?:을|를|은|는|이|가)\s+")
_ASK = "어떤 낱말의 발음이 궁금하세요? 낱말이나 비교할 두 표현을 따옴표로 표시해 주세요."
_RULE_QUERY = re.compile(r"규칙|현상|원리|(?:비음|자음|유음|모음)\s*동화|음화|받침.{0,8}(?:종류|몇)")
_SPEAKER = re.compile(r"^(?:(?:우리|저희)\s*)?(?:아이|애|딸|아들|아기|저|나)(?:의|가|이|는|은)?$")
_PERFORMANCE = re.compile(r"어때|어떤가|어떻|이상|틀리|틀린|맞나|맞았|맞을|제대로|정확|잘\s*했")
_PARSER = threading.local()


def _words(fragment):
    return _TOKEN.findall(fragment)


def _parts(text):
    # Production already uses the Korean MeCab analyzer for pronunciation. Isolated RAG
    # installations without it can still resolve quoted words and simple dictionary requests.
    if not hasattr(_PARSER, "analyzer"):
        try:
            from mecab import MeCab
        except ImportError:
            _PARSER.analyzer = None
        else:
            _PARSER.analyzer = MeCab()
    if _PARSER.analyzer is None:
        return {}
    return {part.span.start: part.feature.pos for part in _PARSER.analyzer.parse(text)}


def _comparison(text):
    """Quoting is optional. Object and reported-speech particles delimit both spans."""
    quoted = _QUOTED.findall(text)
    marker = None
    for candidate in _SAY_AS.finditer(text):
        prefix = text[:candidate.start()]
        term = re.search(r"[가-힣]*$", prefix)
        if re.search(r"(?:^|\s)(?:대|표준\s*발음|소리|제대)$", prefix):
            continue
        if candidate[0] in ("로", "으로"):
            parts = _parts(text)
            if candidate.start() not in parts and parts.get(term.start(), "").startswith("MA"):
                continue
        marker = candidate
        break
    if len(quoted) == 2 and (marker or re.search(r"맞|틀|차이|같|다르", text)):
        return *quoted, False
    if not marker:
        return None
    before = text[:marker.start()].rstrip()
    boundaries = list(_OBJECT.finditer(before))
    if not boundaries:
        return None
    boundary = boundaries[-1]
    right = re.sub(r"^(?:왜|혹시)\s+", "", before[boundary.end():])
    heard = _words(right)
    if not heard:
        return None
    left = before[:boundary.start()].rstrip()
    written_quotes = _QUOTED.findall(left)
    # In an unquoted report the repeated phrase length anchors the start after introductory prose.
    written = written_quotes[-1] if written_quotes else " ".join(_words(left)[-len(heard):])
    marked_word = left.split()[-1] + boundary[0].strip() if left else ""
    ambiguous = not written_quotes and len(marked_word) == len(heard[-1])
    return written, " ".join(heard), ambiguous


def _lookup_subject(text, lookup):
    quotes = _QUOTED.findall(text)
    if len(quotes) == 1:
        return quotes[0]
    if quotes:
        return None
    if named := _NAMED.search(text):
        return named[1]
    matches = list(_TOKEN.finditer(text))
    tokens = [m[0] for m in matches]
    if len(tokens) == 1 and not _FILLER.match(tokens[0]):
        return tokens[0]
    if not _SPEECH.search(text):
        return None
    # The question's main pronunciation cue commonly follows introductory material ("책을 읽다가 …").
    # Prefer the explicit noun when present, otherwise the last speech verb.
    cues = [i for i, token in enumerate(tokens) if _SPEECH.search(token)]
    noun_cues = [i for i in cues if tokens[i].startswith(("발음", "소리"))]
    cue = (noun_cues or cues)[-1]
    tags = _parts(text)

    def plausible(i):
        w = tokens[i]
        if _FILLER.match(w) or w in _PRONOUNS:
            return False
        tag = tags.get(matches[i].start())
        if tag is None:
            return w not in {"무슨", "무엇", "어느"} and not w.endswith(("는데", "던데", "니까", "다가"))
        # Pronunciation requests normally mention a noun (including unknown proper names),
        # or a dictionary/inflected predicate in subject position. Discard narration.
        if (marked := _CASE.fullmatch(w)) and lookup(marked[1]):
            return True
        return tag.startswith(("NNG", "NNP", "NR", "SL")) or (
            tag.startswith(("VV", "VA")) and lookup(w) and not w.endswith(("는데", "던데", "다가"))
        )

    before = [w for i, w in enumerate(tokens[:cue]) if plausible(i)]
    after = [tokens[i] for i in range(cue + 1, len(tokens))
             if plausible(i) and not tags.get(matches[i].start(), "").startswith(("VV", "VA"))]
    # A noun sequence before the query is one phrase. Keep unindexed nouns and a final
    # conjugated word so a partial answer explicitly names every missing component.
    end = cue - 1
    while end >= 0 and (_FILLER.match(tokens[end]) or tokens[end] in _PRONOUNS):
        end -= 1
    if end >= 1 and (plausible(end) or _CASE.fullmatch(tokens[end])):
        start = end
        while start:
            previous = matches[start - 1]
            word_tags = [tag for pos, tag in tags.items() if previous.start() <= pos < previous.end()]
            noun = (all(tag.startswith(("NNG", "NNP", "XSN", "XPN")) for tag in word_tags)
                    if word_tags else bool(lookup(previous[0])) and not _CASE.fullmatch(previous[0]))
            if not noun or _FILLER.match(previous[0]) or previous[0] in _PRONOUNS:
                break
            start -= 1
        if start < end:
            return " ".join(tokens[start:end + 1])
    if before:
        return before[-1]
    return after[-1] if after else None


def _forms(word, lookup, *, strip_case=False):
    record = lookup(word)
    if not record and strip_case and (m := _CASE.fullmatch(word)):
        word = m[1]
        record = lookup(word)
    if not record:
        return word, []
    results = []
    for entry_id, item in record["entries"].items():
        forms = list(dict.fromkeys(item.get("forms") or []))
        url = item.get("source")
        if not forms or not str(entry_id).isdigit() or url != (
            f"https://krdict.korean.go.kr/kor/dicSearch/SearchView?ParaWordNo={entry_id}"
        ):
            continue
        label = item.get("lemma") or word
        sense = item.get("definition") or item.get("origin")
        if sense:
            label += f"({sense.rstrip('.')})"
        spelling = ", ".join(f"[{form}]" for form in forms)
        citation = {
            "doc_id": f"krdict:{entry_id}", "document": "한국어기초사전", "institution": "국립국어원",
            "section": label, "url": url, "url_anchor": url, "quote": spelling,
            "explanation": f"‘{word}’의 사전 발음은 {spelling}입니다.",
            "license": "CC BY-SA 2.0 KR", "license_url": "https://creativecommons.org/licenses/by-sa/2.0/kr/",
        }
        results.append((label, forms, citation))
    return word, results


def _display(word, entries, readings):
    forms = list(dict.fromkeys(form for _, values, _ in entries for form in values))
    groups = {tuple(values) for _, values, _ in entries}
    if len(groups) > 1:
        # Different senses of a homograph can have different pronunciations.
        text = " / ".join(dict.fromkeys(f"{label} " + "·".join(f"[{v}]" for v in values)
                                        for label, values, _ in entries))
        answer = f"‘{word}’의 사전 발음은 뜻에 따라 달라요. {text}."
    else:
        rendered = ", ".join(f"[{form}]" for form in forms)
        answer = f"‘{word}’의 사전 발음은 {rendered}입니다."
    for spoken in readings:
        matches = [any(spoken.replace("ː", "") == form.replace("ː", "") for form in variants)
                   for variants in groups]
        if all(matches):
            answer += f" 적어 주신 발음 [{spoken}]도 이 목록에 있어요."
        elif any(matches):
            answer += f" 적어 주신 [{spoken}]은 일부 뜻의 발음과 일치해요."
        else:
            answer += f" 적어 주신 [{spoken}]은 이 낱말의 사전 발음과 달라요."
    return answer


@cache
def _rule_index():
    corpus = catalog()
    return LexicalIndex([
        SimpleNamespace(doc_id=key, index_text=" ".join([description, *corpus["topics"][key]]))
        for key, description in corpus["articles"].items()
    ])


def rule_answer(text, article=None):
    index = catalog()
    if article is None:
        matched = [key for key, terms in index["topics"].items() if any(t in text for t in terms)]
        if len(matched) == 1:
            article = matched[0]
        elif not matched and len(set(tokens(text))) >= 2:
            first, second, *_ = sorted(_rule_index().scores(text), key=lambda hit: -hit[1])
            if first[1] < .22 or first[1] - second[1] < .07:
                return None
            article = first[0]
        else:
            return None
    if str(article) not in index["articles"]:
        return None
    evidence = note(index, str(article))
    anchor = index["anchors"].get(str(article))
    url = evidence["url"] + (f"&regltn_no={anchor}#a{anchor}" if anchor else "")
    return Answer("answer", "public_rule", evidence["text"], ({
        "doc_id": evidence["chunk_id"], "institution": "국립국어원", "document": "표준 발음법",
        "section": f"제{article}항", "url": url, "url_anchor": url,
        "quote": "", "explanation": evidence["text"], "display_policy": evidence["display_policy"],
    },))


def dictionary_question(text, lookup, sentence_reader=None):
    if not text or _CLINICAL.search(_QUOTED.sub("", text)):
        return Answer("abstain", "outside_pronunciation", "사전 발음이나 발음 규칙에 관해 질문해 주세요.")
    clause = re.fullmatch(r"(?:표준\s*발음법\s*)?(?:제\s*)?(\d{1,2})\s*항(?:은|이|에\s*대해)?\s*"
                          r"(?:뭔가요|뭐야|뭐예요|알려\s*줘|알려\s*주세요|설명해\s*줘)?[.?!]?", text)
    if clause:
        return rule_answer(text, int(clause[1])) or Answer(
            "abstain", "unsupported_clause", "이 조항의 설명은 현재 제공되는 공개 자료에 없어요."
        )
    comparison = _comparison(text)
    quoted = _QUOTED.findall(text)
    several = len(quoted) >= 3 and re.search(r"둘|모두|다\s*(?:맞|되|괜찮)", text)
    if comparison:
        target, reported, ambiguous = comparison
        if ambiguous:
            return Answer("abstain", "unclear_particle", "읽으려던 낱말에 조사까지 포함되나요? "
                          "읽으려던 표현과 들린 소리를 각각 따옴표로 감싸 주세요.")
        words, sounds = target.split(), reported.split()
        if not words or len(words) != len(sounds):
            return Answer("abstain", "unclear_alignment", _ASK)
        pairs = list(zip(words, sounds))
        if any(a != b for a, b in pairs):
            pairs = [(a, b) for a, b in pairs if a != b]
        pairs = [(word, [sound]) for word, sound in pairs]
    elif several:
        words = [quoted[0]]
        pairs = [(quoted[0], list(dict.fromkeys(quoted[1:])))]
    else:
        if sentence_reader and (sentence := sentence_target(text, _parts)):
            return Answer(*sentence_answer(sentence, sentence_reader, _parts(sentence),
                                           lambda n: rule_answer("", n), lambda word: _forms(word, lookup)))
        if not quoted:
            if found := rule_answer(text):
                return found
            if _RULE_QUERY.search(text):
                return Answer("abstain", "rule_not_found", "이 규칙을 설명할 공개 발음 자료를 찾지 못했어요.")
        target = _lookup_subject(text, lookup)
        if target and not quoted and _SPEAKER.fullmatch(target) and _PERFORMANCE.search(text):
            return Answer("abstain", "personal_observation", "확인하려는 낱말과 들린 소리를 적어 주세요. "
                          "사전에서 비교할 수 있는 발음을 찾아 드릴게요.")
        if not target:
            return Answer("abstain", "unclear_subject", _ASK)
        words = target.split()
        pairs = [(word, []) for word in words]

    messages, sources = [], {}
    for word, readings in pairs:
        word, entries = _forms(word, lookup, strip_case=not comparison and not _QUOTED.search(text))
        if entries:
            messages.append(_display(word, entries, readings))
            for _, _, citation in entries:
                sources[citation["doc_id"]] = citation
        else:
            messages.append(f"‘{word}’의 발음은 현재 사전 자료에서 확인할 수 없어요.")
    if len(words) > 1 and sources:
        messages.append("이 비교는 낱말별 사전 발음을 기준으로 해요. 이어 읽을 때는 소리가 달라질 수 있어요.")
    return Answer("answer" if sources else "abstain", "dictionary" if sources else "word_not_found",
                  " ".join(messages), tuple(sources.values()))
