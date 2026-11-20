SOUNDS = {
    "a": "A",
    "e": "E",
    "ɛ": "E",
    "i": "I",
    "o": "O",
    "u": "U",
    "ʌ": "EO",
    "ɯ": "EU",
    "ja": "iA",
    "je": "iE",
    "jɛ": "iE",
    "jʌ": "iEO",
    "jo": "iO",
    "ju": "iU",
    "wa": "oA",
    "we": "oE",
    "wɛ": "oE",
    "wʌ": "uEO",
    "wi": "uI",
    "ɰi": "euI",
    "p": "B",
    "b": "B",
    "pʼ": "BB",
    "pʰ": "Ph",
    "t": "D",
    "d": "D",
    "tʼ": "DD",
    "tʰ": "Th",
    "k": "G",
    "g": "G",
    "ɡ": "G",
    "kʼ": "GG",
    "kʰ": "Kh",
    "tɕ": "J",
    "dʑ": "J",
    "tɕʼ": "JJ",
    "tɕʰ": "CHh",
    "s": "S",
    "ɕ": "S",
    "sʼ": "SS",
    "ɕʼ": "SS",
    "h": "H",
    "ɦ": "H",
    "m": "M",
    "n": "N",
    "ŋ": "NG",
    "ɾ": "R",
    "l": "L",
}
ALIASES = {"p": "B", "t": "D", "k": "G", "L": "R"}


def align_phone_times(phones, groups):
    """Monotonic phoneme alignment; keep measured starts and silence gaps.

    Most Korean TTS/G2P sequences match one-to-one. Rare deleted target phones
    share the preceding measured interval; they are explicitly tagged inferred.
    No uniform stretching of the sentence is used.
    """
    n, m = len(phones), len(groups)
    d = [[0.0] * (m + 1) for _ in range(n + 1)]
    for i in range(n + 1):
        d[i][0] = i
    for j in range(m + 1):
        d[0][j] = j

    def cost(a, b):
        return 0 if ALIASES.get(a, a) == ALIASES.get(b, b) else 1.25

    for i in range(1, n + 1):
        for j in range(1, m + 1):
            d[i][j] = min(
                d[i - 1][j - 1] + cost(phones[i - 1], groups[j - 1]["phone"]),
                d[i - 1][j] + 1,
                d[i][j - 1] + 1,
            )
    pairs = []
    i, j = n, m
    while i or j:
        if (
            i
            and j
            and abs(d[i][j] - d[i - 1][j - 1] - cost(phones[i - 1], groups[j - 1]["phone"])) < 1e-7
        ):
            pairs.append((i - 1, j - 1))
            i -= 1
            j -= 1
        elif i and abs(d[i][j] - d[i - 1][j] - 1) < 1e-7:
            pairs.append((i - 1, None))
            i -= 1
        else:
            pairs.append((None, j - 1))
            j -= 1
    pairs.reverse()
    spans = [None] * n
    pending = []
    last = None
    for pi, gi in pairs:
        if pi is None:
            if last is not None:
                spans[last]["end"] = groups[gi]["end"]
                spans[last]["inferred"] = True
            else:
                pending.append(gi)
        elif gi is not None:
            g = groups[gi]
            spans[pi] = {
                "phone": phones[pi],
                "start": groups[pending[0]]["start"] if pending else g["start"],
                "end": g["end"],
                "enginePhone": g["raw"],
                "inferred": bool(pending) or cost(phones[pi], g["phone"]) != 0,
            }
            pending = []
            last = pi
    # Fill only unmatched runs, using a neighbouring measured phoneme interval.
    k = 0
    while k < n:
        if spans[k] is not None:
            k += 1
            continue
        end = k
        while end < n and spans[end] is None:
            end += 1
        left = k - 1 if k else None
        right = end if end < n else None
        anchor = left if left is not None else right
        if anchor is None:
            raise ValueError("음성과 한글 음소를 정렬하지 못했습니다.")
        lo, hi = spans[anchor]["start"], spans[anchor]["end"]
        slots = list(range(k, end))
        slots = ([left] + slots) if left is not None else slots + [right]
        width = (hi - lo) / len(slots)
        for offset, slot in enumerate(slots):
            spans[slot] = {
                "phone": phones[slot],
                "start": lo + width * offset,
                "end": lo + width * (offset + 1),
                "enginePhone": spans[anchor]["enginePhone"] if slot == anchor else "",
                "inferred": True,
            }
        k = end
    for i, s in enumerate(spans):
        if i + 1 < n:
            s["end"] = min(s["end"], spans[i + 1]["start"])
        if s["end"] <= s["start"]:
            raise ValueError("유효하지 않은 음소 재생 구간입니다.")
    return spans
