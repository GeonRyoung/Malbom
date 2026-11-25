"""Build two offline pages for the public OLKAVS syllable listening audit."""

import argparse
import base64
import hashlib
import json
import wave
from pathlib import Path
from zipfile import ZipFile

from pronunciation import encode
from webtest.sentence_feedback import PHONE

HERE = Path(__file__).resolve().parent


def page(template, payload):
    text = (HERE / "webtest" / template).read_text(encoding="utf-8")
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
    return text.replace("<!--DATA-->", encoded)


def build(archive, samples, output):
    audit = json.loads((HERE / "audit/public-sample-modality-comparison.json").read_text("utf-8"))
    sentences, key = [], {}
    with ZipFile(archive) as bundle:
        for audited in audit["details"]:
            sid = audited["id"]
            row = json.loads(bundle.read(f"analysis-{sid}.json"))
            path = samples / f"{sid}.wav"
            raw = path.read_bytes()
            if hashlib.sha256(raw).hexdigest() != audited["audio_sha256"]:
                raise ValueError(f"{sid}: original audio checksum mismatch")
            with wave.open(str(path)) as wav:
                duration = wav.getnframes() / wav.getframerate()
            sample = row["sample"]
            if (sid != sample["id"] or abs(duration - sample["duration_sec"]) > .01
                    or row["reference"]["phones"] != audited["av"]["reference"]
                    or row["prediction"]["phones"] != audited["av"]["prediction"]):
                raise ValueError(f"{sid}: incompatible analysis")
            ref = row["alignment"]["reference"]
            if ref["status"] != "aligned":
                raise ValueError(f"{sid}: no reference timings")
            alignment = row["comparison"]["alignment"]
            events = [e for e in alignment if e["reference_index"] is not None]
            if len(events) != len(alignment):
                raise ValueError("This audit needs explicit syllable ownership for insertions.")
            slots, cursor = [], 0
            for word in row["sentence_feedback"]["words"]:
                written, surface, start = word["word"], word["form"], word["start"]
                if written != sample["text"][start:word["end"]] or len(surface) != len(written):
                    raise ValueError(f"{sid}: ambiguous syllable mapping")
                # Use the same reference-alignment method to cue every word.
                # The full original remains available when estimated boundaries are inaccurate.
                word_timings = ref["segments"][cursor:cursor + len(encode(surface))]
                begin = max(0, word_timings[0]["start_sec"] - .18)
                end = min(duration, word_timings[-1]["end_sec"] + .18)
                for offset, (syllable, target) in enumerate(zip(written, surface, strict=True)):
                    phones = list(encode(target))
                    group = events[cursor:cursor + len(phones)]
                    if ([e["reference"] for e in group] != phones
                            or [e["reference_index"] for e in group] != list(range(cursor, cursor + len(phones)))):
                        raise ValueError(f"{sid}: inconsistent phone alignment")
                    item = f"{sid}-{start + offset}"
                    slots.append(dict(id=item, char=start + offset, syllable=syllable,
                                      start=begin, end=end))
                    key[item] = dict(sentence=sample["text"], word=written, syllable=syllable,
                                     target=target, expected=[PHONE[p] for p in phones],
                                     predicted=[PHONE[e["predicted"]] for e in group if e["predicted"]],
                                     flagged=any(e["operation"] != "match" for e in group))
                    cursor += len(phones)
            if cursor != len(events) or len(slots) != sum("가" <= c <= "힣" for c in sample["text"]):
                raise ValueError(f"{sid}: incomplete coverage")
            sentences.append(dict(text=sample["text"], slots=slots,
                                  audio="data:audio/wav;base64," + base64.b64encode(raw).decode()))
    batch = hashlib.sha256(json.dumps(["team-listening-v1", audit["model"], key], sort_keys=True).encode()).hexdigest()
    output.mkdir(parents=True, exist_ok=True)
    (output / "01-원음검수.html").write_text(page("blind_listen.html", {
        "batch": batch, "sentences": sentences}), encoding="utf-8")
    (output / "02-결과대조.html").write_text(page("blind_compare.html", {
        "batch": batch, "model": audit["model"], "key": key}), encoding="utf-8")
    print(f"{len(sentences)} recordings, {len(key)} syllables, {sum(v['flagged'] for v in key.values())} flagged")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("archive", "samples", "output"):
        parser.add_argument("--" + name, required=True, type=Path)
    args = parser.parse_args()
    build(args.archive, args.samples, args.output)
