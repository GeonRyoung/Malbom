"""Build every alignment pair with explicit, conservative text-position context.

No inference or G2P occurs here. referenceText is the supplied reference reading.
If supplied reference phones differ from its decomposition, positions remain unknown.
"""

import re
import unicodedata

from scripts.phone_metrics import align_phones

ONSETS = [
    "k0",
    "kk",
    "nn",
    "t0",
    "tt",
    "rr",
    "mm",
    "p0",
    "pp",
    "s0",
    "ss",
    "-",
    "c0",
    "cc",
    "ch",
    "kh",
    "th",
    "ph",
    "h0",
]
VOWELS = [
    "aa",
    "qq",
    "ya",
    "yq",
    "vv",
    "ee",
    "yv",
    "ye",
    "oo",
    "wa",
    "wq",
    "wo",
    "yo",
    "uu",
    "wv",
    "we",
    "wi",
    "yu",
    "xx",
    "xi",
    "ii",
]
CODAS = dict(
    enumerate(
        [
            None,
            "kf",
            "kf",
            "kf",
            "nf",
            "nf",
            "nf",
            "tf",
            "ll",
            "kf",
            "mf",
            "ll",
            "ll",
            "ll",
            "pf",
            "ll",
            "mf",
            "pf",
            "pf",
            "tf",
            "tf",
            "ng",
            "tf",
            "tf",
            "kf",
            "tf",
            "pf",
            "tf",
        ]
    )
)
TOKENS = set(ONSETS + VOWELS + list(CODAS.values())) - {"-"}
TOKENS.discard(None)
SLOTS = (
    {p: "onset" for p in ONSETS if p != "-"}
    | {p: "vowel" for p in VOWELS}
    | {p: "coda" for p in CODAS.values() if p}
)


def positions(text):
    if any(unicodedata.category(c)[0] in {"L", "N"} and not "가" <= c <= "힣" for c in text):
        raise ValueError("Unsupported transcript symbol; provide explicit referencePhones")
    result = []
    for word_index, match in enumerate(re.finditer(r"[가-힣]+", text)):
        for syllable, char in enumerate(match.group()):
            code = ord(char) - 0xAC00
            if not 0 <= code < 11172 or (code % 28 and code % 28 not in CODAS):
                raise ValueError("Reference reading needs Hangul with supported final phones")
            for slot, token in [
                ("onset", ONSETS[code // 588]),
                ("vowel", VOWELS[code // 28 % 21]),
                ("coda", CODAS.get(code % 28)),
            ]:
                if token and token != "-":
                    result.append(
                        {
                            "token": token,
                            "wordIndex": word_index,
                            "charIndex": match.start() + syllable,
                            "syllableIndex": syllable,
                            "slot": slot,
                            "onset": ONSETS[code // 588] if code // 588 != 11 else None,
                            "reliable": not code % 28 or code % 28 in {1, 4, 7, 8, 16, 17, 21},
                        }
                    )
    return result


def ambiguous_alignment(reference, observed):
    """Count optimal edit paths, capped at two. Never invent a unique mapping."""
    costs = list(range(len(observed) + 1))
    ways = [1] * len(costs)
    for i, a in enumerate(reference, 1):
        next_cost = [i]
        next_ways = [1]
        for j, b in enumerate(observed, 1):
            candidates = [costs[j] + 1, next_cost[j - 1] + 1, costs[j - 1] + (a != b)]
            best = min(candidates)
            next_cost.append(best)
            next_ways.append(
                min(
                    2,
                    sum(
                        count
                        for cost, count in zip(candidates, [ways[j], next_ways[j - 1], ways[j - 1]])
                        if cost == best
                    ),
                )
            )
        costs, ways = next_cost, next_ways
    return ways[-1] > 1


def build_pairs(data):
    text, reading = data["text"], data["referenceText"]
    source = data.get("referenceSource") or "provided"
    if source not in {"provided", "confirmed_transcript", "asr_hypothesis", "none"}:
        raise ValueError("Invalid reference provenance")
    if (
        not isinstance(text, str)
        or not isinstance(reading, str)
        or len(text) > 2000
        or len(reading) > 2000
    ):
        raise ValueError("Invalid text")
    observations = data["observations"]
    reference = data.get("referencePhones")
    try:
        places = positions(reading)
    except ValueError:
        places = []
    if source == "none":
        if reference:
            raise ValueError("Unreferenced speech cannot contain target phones")
        reference = []
        places = []
    elif reference is None:
        reference = [p["token"] for p in places]
    if (
        not isinstance(reference, list)
        or len(reference) > 512
        or (not reference and source != "none")
        or any(t not in TOKENS for t in reference)
    ):
        raise ValueError("Provide 1..512 valid referencePhones or a supported referenceText")
    if (
        not isinstance(observations, list)
        or len(observations) > 512
        or not (reference or observations)
    ):
        raise ValueError("At most 512 observations required, empty speech is invalid")
    for item in observations:
        if not isinstance(item, dict) or item.get("token") not in TOKENS:
            raise ValueError("Unknown observed phone")
    mapped = [p["token"] for p in places] == reference
    supplied = data.get("referenceContexts")
    if supplied is not None and (not isinstance(supplied, list) or len(supplied) != len(reference)):
        raise ValueError("One context per reference phone required")

    def boundary(i, j):
        if not 0 <= j < len(places):
            return "pause"
        a, b = places[i], places[j]
        if a["charIndex"] == b["charIndex"]:
            return "same_syllable"
        left, right = sorted([a["charIndex"], b["charIndex"]])
        between = reading[left + 1 : right]
        if any(not c.isspace() for c in between):
            return "pause"
        # A space does not tell us whether the speaker paused. Only explicit
        # acoustic/manual context may assert a continuous word boundary.
        return "unknown" if a["wordIndex"] != b["wordIndex"] else "syllable"

    target_index = observed_index = 0
    pairs = []
    ambiguous = ambiguous_alignment(reference, [o["token"] for o in observations])
    for target, observed in align_phones(reference, [o["token"] for o in observations]):
        place = places[target_index] if mapped and target is not None else None
        context = None
        phonetic = None
        if target is not None:
            phonetic = {
                "slot": SLOTS[target],
                "leftBoundary": "unknown",
                "rightBoundary": "unknown",
                "onset": "unknown",
                "syllablePosition": "unknown",
                "facts": [],
                "reliable": True,
            }
            if place:
                phonetic.update(
                    leftBoundary=boundary(target_index, target_index - 1),
                    rightBoundary=boundary(target_index, target_index + 1),
                    onset=place["onset"],
                    syllablePosition="initial" if place["syllableIndex"] == 0 else "noninitial",
                    reliable=place["reliable"],
                )
            if supplied:
                phonetic.update(supplied[target_index])
            phonetic.update(
                slot=SLOTS[target],
                left=reference[target_index - 1] if target_index else None,
                right=reference[target_index + 1] if target_index + 1 < len(reference) else None,
            )
            if ambiguous:
                phonetic["reliable"] = False
        item = observations[observed_index] if observed is not None else {}
        pairs.append(
            {
                "pairId": f"p{len(pairs) + 1}",
                "target": target,
                "observed": observed,
                "targetIndex": target_index if target is not None else None,
                "observedIndex": observed_index if observed is not None else None,
                "operation": "insertion"
                if target is None
                else "deletion"
                if observed is None
                else "match"
                if target == observed
                else "substitution",
                "previousTarget": reference[target_index - 1] if target_index else None,
                "nextTarget": reference[target_index + 1]
                if target is not None and target_index + 1 < len(reference)
                else None,
                "context": context,
                "phoneticContext": phonetic,
                "startMs": item.get("startMs"),
                "endMs": item.get("endMs"),
                "confidence": item.get("confidence"),
                "uncertain": item.get("uncertain", False),
            }
        )
        target_index += target is not None
        observed_index += observed is not None
    return {
        "schemaVersion": "2",
        "text": text,
        "referenceText": reading,
        "referenceSource": source,
        "modelVersion": data["modelVersion"],
        "pairs": pairs,
    }
