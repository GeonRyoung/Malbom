import re
import unicodedata
from functools import lru_cache

PHONES = [
    "<blank>",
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
    "c0",
    "cc",
    "ch",
    "kh",
    "th",
    "ph",
    "h0",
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
    "kf",
    "nf",
    "tf",
    "ll",
    "mf",
    "pf",
    "ng",
]
ON = "k0 kk nn t0 tt rr mm p0 pp s0 ss _ c0 cc ch kh th ph h0".split()
VOW = "aa qq ya yq vv ee yv ye oo wa wq wo yo uu wv we wi yu xx xi ii".split()
COD = {1: "kf", 4: "nf", 7: "tf", 8: "ll", 16: "mf", 17: "pf", 21: "ng"}
assert set(ON + VOW + list(COD.values())) - {"_"} == set(PHONES[1:])


@lru_cache(maxsize=100000)
def encode(s):
    if not re.fullmatch("[가-힣]+", s):
        raise ValueError("non-Hangul surface: " + s)
    result = []
    for c in s:
        n = ord(c) - 0xAC00
        o = ON[n // 588]
        if o != "_":
            result.append(o)
        result.append(VOW[n // 28 % 21])
        end = n % 28
        if end:
            if end not in COD:
                raise ValueError("non-surface coda in " + s)
            result.append(COD[end])
    return tuple(result)


HOURS = "영 한 두 세 네 다섯 여섯 일곱 여덟 아홉 열 열한 열두".split()
DIGITS = "영일이삼사오육칠팔구"


def sino(n):
    if n < 10:
        return DIGITS[n]
    tens, units = divmod(n, 10)
    return (DIGITS[tens] if tens > 1 else "") + "십" + (DIGITS[units] if units else "")


def normalize(raw):
    s = unicodedata.normalize("NFC", raw)
    changes = []

    def sub_time(m):
        hour = int(m[1])
        minute = int(m[2]) if m[2] is not None else None
        if not (1 <= hour <= 12 and (minute is None or 0 <= minute <= 59)):
            return m[0]
        value = HOURS[hour] + " 시" + (" " + sino(minute) + " 분" if minute is not None else "")
        changes.append([m[0], value])
        return value

    s = re.sub(
        r"(?<![0-9])([0-9]{1,2})\s*시(?:\s*([0-9]{1,2})\s*분)?(?=$|[\s.,?!…~]|(?:부터|까지|에|쯤|경|께|이었|였|입니다|이다)(?![A-Za-z0-9]))",
        sub_time,
        s,
    )

    def sub_tv(m):
        changes.append([m[0], "티비"])
        return "티비"

    s = re.sub(r"(?<![A-Za-z])TV(?![A-Za-z])", sub_tv, s)
    # Convert separate prosodic chunks independently at explicit punctuation.
    chunks = [" ".join(x.split()) for x in re.split(r"""[.,?!…~·"'‘’“”]+""", s)]
    chunks = [x for x in chunks if x]
    bad = sorted({c for x in chunks for c in x if c != " " and not "가" <= c <= "힣"})
    return chunks, changes, bad
