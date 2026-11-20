import hashlib
import json
import threading
from collections import OrderedDict
from pathlib import Path

from g2pk2 import G2p
from mecab import MeCab

from .pronunciation import PHONES, encode, normalize
from .rules import make_processor


class Converter(G2p):
    def check_mecab(self):
        pass

    def get_mecab(self):
        return MeCab()


class Raw(OrderedDict):
    def __init__(self, converter):
        super().__init__()
        self.converter = converter

    def __missing__(self, key):
        record = {"output": self.converter(key, descriptive=False, group_vowels=False)}
        if len(self) >= 8192:
            self.popitem(last=False)
        self[key] = record
        return record


class Reference:
    def __init__(self):
        dictionary = Path(__file__).with_name("lexicon.json").read_bytes()
        if (
            hashlib.sha256(dictionary).hexdigest()
            != "96e9718b4fcf928ec10f7a7d710bed50da85677cefab0dc51ee1c914608eb066"
        ):
            raise ValueError("Reference dictionary checksum mismatch")
        converter = Converter()
        self.process = make_processor(Raw(converter), json.loads(dictionary), converter.mecab)
        self.lock = threading.Lock()
        self.phone_to_id = {phone: i for i, phone in enumerate(PHONES)}

    def label_text(self, text):
        if not isinstance(text, str) or not text.strip() or len(text) > 300:
            raise ValueError("1~300자의 문장을 입력해 주세요.")
        chunks, changes, bad = normalize(text)
        if not chunks or bad:
            raise ValueError(
                "읽기를 확인해 한글로 적어 주세요. " + ", ".join(bad), "unsupported_text"
            )
        words = []
        phones = []
        variants = []
        with self.lock:
            try:
                for chunk in chunks:
                    for position, (w, raw, canon, alts, flags, src, _) in enumerate(
                        self.process(chunk)
                    ):
                        start = len(phones)
                        part = [p for s in canon.split() for p in encode(s)]
                        phones.extend(part)
                        if alts:
                            forms = [canon, *alts]
                            variants.append(
                                {
                                    "word_index": len(words),
                                    "word": w,
                                    "start": start,
                                    "end": len(phones),
                                    "forms": forms,
                                    "ids": [
                                        [self.phone_to_id[p] for p in encode(v)] for v in forms
                                    ],
                                    "sources": src,
                                }
                            )
                        words.append(
                            {
                                "word": w,
                                "raw": raw,
                                "canonical": canon,
                                "phones": part,
                                "alternatives": alts,
                                "flags": flags,
                                "break_before": position == 0,
                            }
                        )
            except (KeyError, ValueError) as e:
                raise ValueError("음소 변환 결과를 확인할 수 없습니다. " + str(e)) from e
        return {
            "text": text,
            "normalized": " ".join(chunks),
            "changes": changes,
            "surface": " ".join(w["canonical"] for w in words),
            "raw": " ".join(w["raw"] for w in words),
            "phones": phones,
            "phone_ids": [self.phone_to_id[p] for p in phones],
            "variants": variants,
            "words": words,
            "label_source": "weak_g2pk2_0.0.3_dictionary_v1",
        }
