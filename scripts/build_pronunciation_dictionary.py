"""Build the offline Korean Basic Dictionary pronunciation index from its XML export."""

import argparse
import gzip
import json
import re
from collections import defaultdict
from pathlib import Path
from xml.etree import ElementTree as ET

INDEX = Path(__file__).resolve().parents[1] / "app/coach/krdict-pronunciations.json.gz"


def lexical_entries(path):
    # The export contains malformed XML inside examples. Only the lexical prefix
    # through the first sense boundary contains the pronunciation metadata.
    with path.open("rb") as source:
        fragment = []
        entry = None
        for line in source:
            tag = line.lstrip()
            if tag.startswith(b"<LexicalEntry "):
                fragment = [line]
            elif fragment and tag.startswith(b"<Sense "):
                entry = ET.fromstring(b"".join(fragment) + b"</LexicalEntry>")
                fragment = []
            elif entry is not None and tag.startswith(b'<feat att="definition"'):
                yield entry, ET.fromstring(tag).get("val", "")
                entry = None
            elif tag.startswith(b"</LexicalEntry>"):
                if entry is not None:
                    yield entry, ""
                elif fragment:
                    yield ET.fromstring(b"".join(fragment) + tag), ""
                fragment, entry = [], None
            elif fragment:
                fragment.append(line)


def values(node, key):
    return [f.attrib["val"] for f in node.findall(f"feat[@att='{key}'][@val]")]


def build(directory):
    words = defaultdict(list)
    definitions = {}
    paths = sorted(directory.glob("*.xml"))
    if not paths:
        raise ValueError("Expected Korean Basic Dictionary XML files")
    for path in paths:
        for entry, definition in lexical_entries(path):
            lemma = entry.find("Lemma/feat[@att='writtenForm']")
            if lemma is None:
                continue
            headword = lemma.get("val", "")
            definitions[entry.attrib["val"]] = definition
            by_surface = defaultdict(list)
            for word_form in entry.findall("WordForm"):
                if "발음" in values(word_form, "type"):
                    by_surface[headword].extend(values(word_form, "pronunciation"))
                for part in (word_form, *word_form.findall("FormRepresentation")):
                    for surface in values(part, "writtenForm"):
                        by_surface[surface].extend(values(part, "pronunciation"))
            for surface, readings in by_surface.items():
                forms = list(dict.fromkeys(r for r in readings if re.fullmatch("[가-힣ː ]+", r)))
                if forms and re.fullmatch("[가-힣]+(?: [가-힣]+)*", surface):
                    words[surface].append(
                        [
                            entry.attrib["val"],
                            headword,
                            forms,
                            next(iter(values(entry, "partOfSpeech")), ""),
                            next(iter(values(entry, "origin")), ""),
                        ]
                    )
    for rows in words.values():
        ambiguous = len({frozenset(row[2]) for row in rows}) > 1
        for row in rows:
            row.append(definitions[row[0]] if ambiguous else "")
    return words


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("xml_directory", type=Path)
    parser.add_argument("--output", type=Path, default=INDEX)
    args = parser.parse_args()
    words = build(args.xml_directory)
    raw = json.dumps(words, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    args.output.write_bytes(gzip.compress(raw, compresslevel=9, mtime=0))
    print(f"{len(words):,} spellings with cited pronunciations")
