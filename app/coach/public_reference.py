"""Search source-linked public pronunciations and optionally internal pilot clauses."""

import os
import re
import threading
import unicodedata
from functools import cache

from app.analysis.internal import post
from app.coach.pronunciation_dictionary import lookup
from app.core.errors import ProblemError

# A clause mention inside an unrelated question does not establish support.
_CLAUSE_REQUEST = re.compile(
    r"(?:표준\s*발음법\s*)?(?:제\s*)?([1-9][0-9]?)\s*항"
    r"(?:이\s*(?:뭐예요|무슨\s*규칙인가요)|(?:의)?\s*내용(?:을)?\s*"
    r"(?:알고\s*싶어요|알려\s*주세요))?\s*[?.]?"
)


_READ_LOCK = threading.Lock()


@cache
def _converter():
    from app.analysis.reference import Converter

    return Converter()


def _read_sentence(text: str) -> str | None:
    # MeCab and its converter are shared. Keep individual questions out of caches.
    with _READ_LOCK:
        try:
            return _converter()(text, descriptive=False, group_vowels=False)
        except (ImportError, LookupError):
            return None


class PublicReferenceSearch:
    def __init__(self):
        from malbom_coach_evidence.caregiver_reference import CaregiverReference

        self._reference = CaregiverReference(
            enabled=os.environ.get("MALBOM_PUBLIC_REFERENCE_PILOT") == "1",
            dictionary_lookup=lookup,
            sentence_reader=_read_sentence,
        )

    def lookup(self, question: str) -> dict:
        match = _CLAUSE_REQUEST.fullmatch(unicodedata.normalize("NFC", question).strip())
        if match:
            return self._reference.search_clause(int(match[1])).public()
        return self._reference.search(question).public()


class CloudReferenceSearch:
    def __init__(self, origin: str):
        self.url = origin.rstrip("/") + "/reference"

    def lookup(self, question: str) -> dict:
        try:
            return post(self.url, {"question": question})
        except (OSError, ValueError):
            raise ProblemError(
                503, "SERVICE_UNAVAILABLE", "발음 자료를 조회할 수 없습니다."
            ) from None
