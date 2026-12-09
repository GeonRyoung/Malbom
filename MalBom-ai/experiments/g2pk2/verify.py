from collections import Counter
from itertools import product
from pathlib import Path
import torch
from rapidfuzz.distance import Levenshtein
from common import EXP, BASE, digest, line, read, rows, save
from pronunciation import encode,PHONES,PRIOR

def candidates(r):
    parts=[]
    end=0
    for v in r["variants"]:
        parts.append([tuple(r["phones"][end:v["start"]])])
        parts.append([encode(w) for w in v["forms"]])
        end=v["end"]
    parts.append([tuple(r["phones"][end:])])
    for combination in product(*parts):
        yield tuple(x for p in combination for x in p)

def main():
    e=read(EXP/"finetune/evaluation.json")
    original=torch.load(BASE,weights_only=True,map_location="cpu")
    new=torch.load(EXP/"finetune/best.pt",weights_only=True,map_location="cpu")
    assert digest(BASE)==e["original_sha256"] and digest(EXP/"finetune/best.pt")==e["best_sha256"]
    assert new["config"]["phones"]==original["config"]["phones"]==PHONES and new["epoch"]==e["selected_epoch"]
    assert {k:v.shape for k,v in new["state_dict"].items()}=={k:v.shape for k,v in original["state_dict"].items()}
    all_ids=[r["id"] for r in rows(EXP/"labels/all-utterances.jsonl")]
    assert len(all_ids)==len(set(all_ids))==41932 and set(all_ids)=={r["id"] for r in rows(PRIOR/"audit/source-index.jsonl")}
    owners={}
    for r in rows(EXP/"labels/manifest.jsonl"):
        assert owners.setdefault(r["speaker_id"],r["split"])==r["split"]
    test={r["id"]:r for r in rows(EXP/"labels/test.jsonl")}
    for model in ["baseline","finetuned"]:
        err=ref=0
        seen=set()
        for p in rows(EXP/"audit"/(model+"-predictions.jsonl")):
            if p["split"]!="test":
                continue
            r=test[p["id"]]
            assert p["id"] not in seen
            seen.add(p["id"])
            h=p["predicted_phones"]
            allowed=set(candidates(r))
            assert tuple(p["accepted_reference"]) in allowed
            min_dist=min(Levenshtein.distance(q,h) for q in allowed)
            assert min_dist==p["edits"]==Levenshtein.distance(p["accepted_reference"],h)
            err+=min_dist
            ref+=len(p["accepted_reference"])
        assert seen==set(test) and abs(e["metrics"][model]["test"]["per"]-err/ref)<1e-12
    save(EXP/"audit/verification.json",{"source_utterances":len(all_ids),"split_speakers":dict(Counter(owners.values())),"independently_rescored_test_utterances_per_model":len(test),"original_sha256":digest(BASE),"best_sha256":e["best_sha256"],"earlier_advanced_model_preserved":digest(PRIOR/"finetune/best.pt")==read(PRIOR/"finetune/evaluation.json")["best_sha256"]})
if __name__=="__main__":
    main()
