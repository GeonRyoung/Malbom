"""Run the local g2pk2 label playground and AV checkpoint demo."""
from collections import OrderedDict
from pathlib import Path
from http.server import ThreadingHTTPServer
import math
import os
import shutil
import sys
import threading
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from common import ASSETS, EXP, TRANSFER, read, rows, digest
from pronunciation import PHONES, encode, normalize
from labels import LABEL
from variants import nearest
import convert
from label_rules import make_processor
from media_lab import PhoneLab, LabHandler, LabError, torch
from scripts.phone_recognition import PhoneRecognizer
from sentence_feedback import explain_sentence
import numpy as np

class Raw(OrderedDict):
    def __missing__(self, key):
        record=convert.apply(key)
        if len(self)>=8192:
            self.popitem(last=False)
        self[key]=record
        return record

class ExperimentLab(PhoneLab):
    def __init__(self):
        self.run_dir=ASSETS/"finetune"
        report=read(self.run_dir/"evaluation.json")
        self.config=read(self.run_dir/"config.json")
        if digest(self.run_dir/"best.pt")!=report["best_sha256"] or self.config["phones"]!=PHONES:
            raise RuntimeError("Unexpected checkpoint or phone inventory")
        self.summary={"best_epoch":report["selected_epoch"],"best_validation_per":report["metrics"]["finetuned"]["validation"]["per"],"counts":report["counts"]}
        self.phones=PHONES
        self.phone_to_id={p:i for i,p in enumerate(PHONES)}
        self.device=torch.device("cuda" if torch.cuda.is_available() else "cpu")
        torch.set_num_threads(3)
        self.head=self.av_model=self.visual_model=None
        self.lock=threading.RLock()
        self.review_bundle=EXP/"unused-review"
        self.ffmpeg=shutil.which("ffmpeg")
        if not self.ffmpeg:
            try:
                import imageio_ffmpeg
                self.ffmpeg=imageio_ffmpeg.get_ffmpeg_exe()
            except (ImportError,RuntimeError):
                pass
        self.samples = []
        self.by_id = {}
        self.local_media = os.environ.get("MALBOM_LOCAL_MEDIA") == "1"
        if (EXP / "av-cache/meta.json").is_file():
            self.load_sample_cache()
        convert.init()
        dictionary = ASSETS / "lexicon/corpus-lexicon.json"
        if digest(dictionary) != self.config["allowlist_sha256"]:
            raise RuntimeError("The reference dictionary differs from the trained version")
        self.process=make_processor(Raw(),read(dictionary),convert.converter.mecab)
        self.load_head()

    def load_sample_cache(self):
        pack=read(EXP/"av-cache/meta.json")
        self.bundle = Path(os.environ.get("MALBOM_SAMPLE_MEDIA", Path(pack["original_cache_metadata"]["cache"]) / "phone_av_full"))
        self.matrix=np.memmap(EXP/"av-cache/features.f32",mode="c",dtype=np.float32,shape=(pack["frames"],256))
        manifest=EXP/"labels/validation.jsonl"
        if digest(manifest)!=self.config["split_sha256"]["validation"]:
            raise RuntimeError("Validation labels do not match the trained run")
        self.samples=list(rows(manifest))
        self.by_id={r["id"]:r for r in self.samples}
        for r in rows(self.bundle/"manifest.jsonl"):
            if r["id"] in self.by_id:
                dest=self.by_id[r["id"]]
                assert dest["text"]==r["text"] and dest["start_sec"]==r["start_sec"]
                for k in ("audio_path","audio_samples","audio_sample_rate","mouth_frames_path","mouth_fps","mouth_frames"):
                    dest[k]=r[k]
        assert all("audio_path" in r for r in self.samples)

    def label_text(self,text):
        if not isinstance(text,str) or not text.strip() or len(text)>300:
            raise LabError("1~300자의 문장을 입력해 주세요.")
        chunks,changes,bad=normalize(text)
        if not chunks or bad:
            raise LabError("읽기를 확인해 한글로 적어 주세요. "+", ".join(bad),"unsupported_text")
        words=[]
        phones=[]
        variants=[]
        with self.lock:
            try:
                for chunk in chunks:
                    for position,(w,raw,canon,alts,flags,src,_) in enumerate(self.process(chunk)):
                        start=len(phones)
                        part=[p for s in canon.split() for p in encode(s)]
                        phones.extend(part)
                        if alts:
                            forms=[canon,*alts]
                            variants.append({"word_index":len(words),"word":w,"start":start,"end":len(phones),"forms":forms,
                                "ids":[[self.phone_to_id[p] for p in encode(v)] for v in forms],"sources":src})
                        words.append({"word":w,"raw":raw,"canonical":canon,"phones":part,"alternatives":alts,"flags":flags,
                                      "break_before": position == 0})
            except (KeyError,ValueError) as e:
                raise LabError("음소 변환 결과를 확인할 수 없습니다. "+str(e)) from e
        return {"text":text,"normalized":" ".join(chunks),"changes":changes,"surface":" ".join(w["canonical"] for w in words),
                "raw":" ".join(w["raw"] for w in words),"phones":phones,"phone_ids":[self.phone_to_id[p] for p in phones],
                "variants":variants,"words":words,"label_source":LABEL}

    def reference(self,text):
        return self.label_text(text) if text.strip() else None

    @torch.inference_mode()
    def result(self,matrix,sample,reference,started,media=None):
        if reference and reference.get("variants"):
            if math.prod(len(v["ids"]) for v in reference["variants"])>4096:
                raise LabError("허용 발음 조합이 많습니다. 더 짧은 구간으로 나누어 주세요.")
            from scripts.phone_metrics import greedy_decode
            ids=greedy_decode(self.head(matrix.to(self.device)).argmax(-1).tolist())
            selected,_,_,chosen=nearest(reference,ids)
            reference={**reference,"phones":[PHONES[i] for i in selected],"phone_ids":selected,"selected_alternatives":chosen}
        result = PhoneRecognizer.result(self,matrix,sample,reference,started,media)
        if reference:
            result["sentence_feedback"] = explain_sentence(reference, result["prediction"], result["comparison"])
        return result

    def predict(self,sample_id):
        import time
        r=self.sample(sample_id)
        with self.lock:
            matrix=torch.from_numpy(self.matrix[r["offset"]:r["offset"]+r["frames"]])
            ref={k:r[k] for k in ("text","phones","phone_ids","variants")}
            try:
                live = self.label_text(r["text"])
            except LabError:
                live = {}
            if live.get("phones") == ref["phones"]:
                ref = {**live, **ref}
            ref["label_source"]=LABEL
            return self.result(matrix,{"id":r["id"],"text":r["text"],"split":"validation","speaker_id":r["speaker_id"],
                "duration_sec":r["audio_samples"]/r["audio_sample_rate"]},ref,time.perf_counter(),
                {"kind":"prepared","audio_url":"/api/media/"+r["id"],"mouth_url":"/api/mouth/"+r["id"],
                 "playback_offset_sec":0.0,"source_start_sec":r["start_sec"]})

if __name__=="__main__":
    server=ThreadingHTTPServer(("127.0.0.1",int(os.environ.get("MALBOM_LABEL_PORT","8772"))),LabHandler)
    server.lab=ExperimentLab()
    print("ready",server.server_address,flush=True)
    server.serve_forever()
