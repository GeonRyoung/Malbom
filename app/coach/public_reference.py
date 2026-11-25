"""Internal-only, source-rights-based reference lookup, not private coaching."""

import re
import unicodedata

# A clause mention inside an unrelated question does not establish support.
_CLAUSE_REQUEST = re.compile(
    r"(?:표준\s*발음법\s*)?(?:제\s*)?([1-9][0-9]?)\s*항"
    r"(?:이\s*(?:뭐예요|무슨\s*규칙인가요)|(?:의)?\s*내용(?:을)?\s*"
    r"(?:알고\s*싶어요|알려\s*주세요))?\s*[?.]?"
)


class PublicReferenceSearch:
    def __init__(self):
        # Lazy import: the default WAS deployment need not ship the pilot bundle.
        from malbom_coach_evidence.caregiver_reference import CaregiverReference

        self._reference = CaregiverReference(enabled=True)

    def lookup(self, question: str) -> dict:
        # Only a whole explicit clause request may bypass the frozen example grammar.
        match = _CLAUSE_REQUEST.fullmatch(unicodedata.normalize("NFC", question).strip())
        if match:
            return self._reference.search_clause(int(match[1])).public()
        return self._reference.search(question).public()
