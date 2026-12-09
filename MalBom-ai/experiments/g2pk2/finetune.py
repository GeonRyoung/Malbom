"""Fine-tune the existing OLKAVS CTC head on cached, frozen AV encoder outputs."""
from collections import Counter, defaultdict
from time import monotonic
import numpy as np
import torch
from torch import nn
from torch.utils.data import DataLoader, Dataset
from rapidfuzz.distance import Levenshtein
from common import EXP, BASE, read, rows, save, digest, line
from scripts.train_phone_ctc import collate, batch_loss, save_checkpoint
from scripts.phone_metrics import greedy_decode
from pronunciation import PHONES
from labels import PACK, LABEL
from variants import nearest

OUT = EXP/"finetune"
class Packed(Dataset):
    def __init__(self, records, matrix):
        self.records = records
        self.matrix = matrix
    def __len__(self):
        return len(self.records)
    def __getitem__(self, i):
        r = self.records[i]
        pos = r["offset"]
        return torch.from_numpy(self.matrix[pos:pos+r["frames"]]), torch.tensor(r["phone_ids"]), r["speaker_id"]

@torch.inference_mode()
def evaluate(head, loader, criterion, log=None):
    head.eval()
    total_loss = 0
    totals = Counter()
    speakers = defaultdict(Counter)
    i = 0
    for b in loader:
        loss, logits = batch_loss(head, criterion, b, "cuda")
        total_loss += loss.item()
        for ref, speaker, n, frame_ids in zip(b[1], b[2], b[3].tolist(), logits.argmax(-1).cpu().tolist()):
            tokens = greedy_decode(frame_ids[:n])
            ref = ref.tolist()
            r = loader.dataset.records[i]
            selected,distance,strict,choices=nearest(r,tokens)
            edits = Counter(op.tag for op in Levenshtein.editops(selected, tokens))
            assert sum(edits.values())==distance<=strict
            tally = {"canonical_phones":len(ref),"canonical_edits":strict,"used_alternative":int(bool(choices)),"reference_phones":len(selected),"utterances":1,"substitutions":edits["replace"],"deletions":edits["delete"],"insertions":edits["insert"]}
            totals.update(tally)
            speakers[speaker].update(tally)
            if log is not None:
                r = loader.dataset.records[i]
                log.write(line({"id":r["id"],"split":r["split"],"speaker_id":speaker,"text":r["text"],"reference_phones":r["phones"],
                    "accepted_reference":[PHONES[t] for t in selected],"selected_alternatives":choices,"predicted_phones":[PHONES[t] for t in tokens],"canonical_edits":strict,"edits":distance,"per":distance/len(selected)}))
            i += 1
    def summary(c):
        return {**c,"canonical_per":c["canonical_edits"]/c["canonical_phones"],"per":sum(c[k] for k in ("substitutions","deletions","insertions"))/c["reference_phones"]}
    return {**summary(totals),"ctc_loss":total_loss/totals["canonical_phones"],"speakers":{k:summary(v) for k,v in speakers.items()}}

def main():
    torch.set_num_threads(3)
    torch.manual_seed(2207)
    pre=read(EXP/"audit/preflight.json")
    assert digest(BASE)==pre["head_sha256"]
    orig=torch.load(BASE,map_location="cpu",weights_only=True)
    meta=read(EXP/"labels/meta.json")
    assert orig["config"]["phones"]==meta["phones"]==PHONES
    assert digest(PACK/"features.f32")==read(PACK/"meta.json")["packed_sha256"]
    manifest=EXP/"labels/manifest.jsonl"
    assert meta["manifest_sha256"]==digest(manifest)
    matrix=np.memmap(PACK/"features.f32",dtype=np.float32,mode="c",shape=(meta["packed_frames"],256))
    assert matrix.nbytes==(PACK/"features.f32").stat().st_size
    splits=defaultdict(list)
    owners={}
    offset=0
    seen=set()
    for r in rows(manifest):
        assert owners.setdefault(r["speaker_id"],r["split"])==r["split"] and r["id"] not in seen
        seen.add(r["id"])
        assert r["offset"]>=offset and r["phone_label_source"]==LABEL and [PHONES[i] for i in r["phone_ids"]]==r["phones"]
        offset=r["offset"]+r["frames"]
        assert offset<=len(matrix)
        last=0
        for variant in r["variants"]:
            a,b=variant["start"],variant["end"]
            assert last<=a<b<=len(r["phone_ids"]) and r["phone_ids"][a:b]==variant["ids"][0]
            assert all(ids and all(0<i<len(PHONES) for i in ids) for ids in variant["ids"])
            last=b
        splits[r["split"]].append(r)
    assert offset<=len(matrix)
    assert {k:len(v) for k,v in splits.items()}==meta["counts"]
    OUT.mkdir(exist_ok=False)
    hashes={}
    for s, rr in splits.items():
        p=EXP/"labels"/(s+".jsonl")
        with p.open("w",encoding="utf8") as f:
            for r in rr:
                f.write(line(r))
        hashes[s]=digest(p)
    development=EXP/"labels/development.jsonl"
    with development.open("wb") as f:
        for s in ["train","validation"]:
            f.write((EXP/"labels"/(s+".jsonl")).read_bytes())
    features={**pre["upstream_features"],"counts":{s:len(splits[s]) for s in ["train","validation"]},"manifest_sha256":digest(development)}
    features["visual_features"]={**features["visual_features"],"original_manifest_sha256":features["visual_features"]["manifest_sha256"],"manifest_sha256":digest(development),"counts":features["counts"]}
    config={**orig["config"],"features":features,"phones":PHONES,"label_source":LABEL,"batch_size":32,"epochs":8,"lr":0.0003,"seed":2207,
        "validation_selection":"minimum multi-reference PER; canonical reference preferred on equal edits","allowlist_sha256":digest(EXP/"lexicon/corpus-lexicon.json"),"engine":read(EXP/"audit/engine.json"),
        "initial_checkpoint_sha256":digest(BASE),"split_sha256":hashes,"batches_per_epoch":(len(splits["train"])+31)//32}
    save(OUT/"config.json",config)
    head=nn.Sequential(nn.LayerNorm(256),nn.Linear(256,len(PHONES))).cuda()
    head.load_state_dict(orig["state_dict"],strict=True)
    opt=torch.optim.AdamW(head.parameters(),lr=config["lr"])
    criterion=nn.CTCLoss(blank=0,reduction="sum")
    def loader(split, shuffle=False):
        return DataLoader(Packed(splits[split],matrix),batch_size=32,shuffle=shuffle,collate_fn=collate)
    val=loader("validation")
    baseline=evaluate(head,val,criterion)
    save(OUT/"baseline-validation.json",baseline)
    best=float("inf")
    step=0
    print("initial validation PER",baseline["per"],flush=True)
    with (OUT/"epochs.jsonl").open("x",encoding="utf8",buffering=1) as history:
        for epoch in range(1,config["epochs"]+1):
            start=monotonic()
            head.train()
            loss_sum=0.
            nphones=0
            for b in loader("train",True):
                opt.zero_grad(set_to_none=True)
                raw,_=batch_loss(head,criterion,b,"cuda")
                n=int(b[4].sum().item())
                (raw/n).backward()
                nn.utils.clip_grad_norm_(head.parameters(),5.0,error_if_nonfinite=True)
                opt.step()
                loss_sum+=raw.item()
                nphones+=n
                step+=1
            metrics=evaluate(head,val,criterion)
            epoch_result={"epoch":epoch,"step":step,"train_ctc_loss":loss_sum/nphones,"validation_per":metrics["per"],"validation_ctc_loss":metrics["ctc_loss"],"seconds":monotonic()-start}
            history.write(line(epoch_result))
            print(epoch_result,flush=True)
            save_checkpoint(OUT/"last.pt",head,config,epoch,step,metrics["per"])
            if metrics["per"]<best:
                best=metrics["per"]
                save_checkpoint(OUT/"best.pt",head,config,epoch,step,best)
                save(OUT/"best-validation.json",metrics)
    best_path=OUT/"best.pt"
    frozen=torch.load(best_path,weights_only=True,map_location="cpu")
    freeze_hash=digest(best_path)
    evaluation={}
    for name,weights in [("baseline",orig),("finetuned",frozen)]:
        head.load_state_dict(weights["state_dict"],strict=True)
        with (EXP/"audit"/(name+"-predictions.jsonl")).open("w",encoding="utf8") as f:
            evaluation[name]={s:evaluate(head,loader(s),criterion,f) for s in ("test","validation","train")}
    assert digest(best_path)==freeze_hash and digest(BASE)==pre["head_sha256"]
    save(OUT/"evaluation.json",{"selected_epoch":frozen["epoch"],"best_sha256":freeze_hash,"original_sha256":digest(BASE),"counts":meta["counts"],"metrics":evaluation})
    print("test PER",evaluation["baseline"]["test"]["per"],evaluation["finetuned"]["test"]["per"],flush=True)
if __name__=="__main__":
    main()
