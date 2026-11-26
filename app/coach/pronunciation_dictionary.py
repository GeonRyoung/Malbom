"""Source-linked Korean Basic Dictionary spellings, including documented inflections."""

import gzip
import json
from functools import cache
from pathlib import Path

SOURCE = "https://krdict.korean.go.kr/kor/dicSearch/SearchView?ParaWordNo="


@cache
def _spellings():
    with gzip.open(
        Path(__file__).with_name("krdict-pronunciations.json.gz"), "rt", encoding="utf-8"
    ) as index:
        return json.load(index)


def lookup(word):
    rows = _spellings().get(word)
    if not rows:
        return None
    entries = {
        eid: {
            "lemma": lemma,
            "forms": forms,
            "pos": pos,
            "origin": origin,
            "definition": definition,
            "source": SOURCE + eid,
        }
        for eid, lemma, forms, pos, origin, definition in rows
    }
    sets = {frozenset(entry["forms"]) for entry in entries.values()}
    ambiguous = len(sets) > 1
    return {
        "forms": [] if ambiguous else rows[0][2],
        "entries": entries,
        "ambiguous": ambiguous,
    }
