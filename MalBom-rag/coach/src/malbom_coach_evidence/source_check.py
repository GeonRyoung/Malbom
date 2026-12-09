"""Official-source check for the internal pilot (stdlib only).

Fetches the 국립국어원 한국어 어문 규범 page for 표준어 규정 (제2부 표준 발음법) and extracts
the NORM TEXT of one clause (rule sentence + 붙임 + the official example list), never the
해설/더 알아보기 commentary. Used to (a) confirm the clause text a registry entry points at and
(b) detect drift via a SHA-256 of the normalised norm text.

Network is needed only for fetch_clause()/main(); the parser works on a saved HTML string.
    python3 official_source_check.py pilot_sources.json        # verify every registry source
    python3 official_source_check.py --print 411               # show clause 411 (제18항)
"""
from __future__ import annotations

import hashlib
import html as htmlmod
import json
import re
import sys
import urllib.request
from unicodedata import normalize

UA = "Mozilla/5.0 (malbom-internal-pilot source check)"


def fetch_page(url: str, timeout: int = 30) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310 (fixed https URL)
        return resp.read().decode("utf-8", errors="replace")


def _text(fragment: str) -> str:
    fragment = re.sub(r"(?is)<script.*?</script>|<style.*?</style>", "", fragment)
    fragment = re.sub(r"(?i)<br\s*/?>|</p>|</li>|</div>", "\n", fragment)
    fragment = htmlmod.unescape(re.sub(r"<[^>]+>", "", fragment))
    lines = [re.sub(r"[ \t\u00a0]+", " ", ln).strip() for ln in fragment.split("\n")]
    return "\n".join(ln for ln in lines if ln)


def extract_clause(page_html: str, regltn_no: str) -> dict:
    """Return {path, label, norm_text}. norm_text = rule sentence(s) + official examples.

    Raises ValueError if the clause block is missing or ambiguous.
    """
    if not re.fullmatch(r"\d{1,5}", regltn_no):
        raise ValueError("bad regltn_no")
    start = page_html.find('id="a%s"' % regltn_no)
    if start < 0 or page_html.count('id="a%s"' % regltn_no) != 1:
        raise ValueError("clause block not found or ambiguous")
    nxt = re.search(r'<div id="a\d+" class="in subtit', page_html[start + 10:])
    block = page_html[start: start + 10 + (nxt.start() if nxt else len(page_html))]
    path = re.search(r'regltn_path="([^"]+)"', block)
    head = re.search(r'<span class="subTit01[^"]*">([^<]+)</span>', block)
    if not path or not head:
        raise ValueError("clause header not found")
    label = head.group(1).strip()
    # Norm text = from the clause label up to (not including) the 해설 container.
    body = block[head.start():]
    cut = body.find('class="subList_ex ml20 mb10"')
    if cut < 0:
        cut = body.find('printExplanText')
    if cut >= 0:
        cut = body.rfind("<", 0, cut + 1)  # back up to the opening '<' of that tag
        body = body[:cut]
    if "exp_wrap" in body or "explnaArea" in body:
        raise ValueError("commentary markup leaked into norm text")
    text = normalize("NFC", _text(body))
    if not text.startswith(label) or len(text) <= len(label) + 5:
        raise ValueError("unexpected clause text")
    return {"path": path.group(1), "label": label, "norm_text": text}


def sha256_of(norm_text: str) -> str:
    return hashlib.sha256(normalize("NFC", norm_text).encode("utf-8")).hexdigest()


def verify_registry(registry: dict, page_html: str) -> list:
    """Return a list of (source_id, ok, detail)."""
    out = []
    for src in registry.get("sources", []):
        sid = src["source_id"]
        try:
            c = extract_clause(page_html, src["page_clause_no"])
            ok = (c["path"] == src["clause_path"] and c["label"] == src["clause_label"]
                  and sha256_of(c["norm_text"]) == src["official_text_sha256"]
                  and src["official_quote"] in c["norm_text"])
            out.append((sid, ok, "match" if ok else "MISMATCH %s" % sha256_of(c["norm_text"])))
        except ValueError as exc:
            out.append((sid, False, str(exc)))
    return out


def main(argv: list) -> int:
    if len(argv) == 3 and argv[1] == "--print":
        page = fetch_page("https://korean.go.kr/kornorms/regltn/regltnView.do?regltn_code=0002")
        c = extract_clause(page, argv[2])
        print(c["path"]); print(c["norm_text"]); print("sha256", sha256_of(c["norm_text"]))
        return 0
    if len(argv) != 2:
        print(__doc__); return 2
    with open(argv[1], encoding="utf-8") as fh:
        registry = json.load(fh)
    page = fetch_page(registry["fetch_url"])
    results = verify_registry(registry, page)
    for sid, ok, detail in results:
        print(("OK  " if ok else "FAIL"), sid, detail)
    return 0 if results and all(ok for _, ok, _ in results) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
