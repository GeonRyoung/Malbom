from common import EXP, AI, BASE, TRANSFER, digest, read, rows, save
from pronunciation import PRIOR
from pathlib import Path
import numpy as np

def main():
    audit=read(EXP/"audit/preflight.json")
    assert digest(BASE)==audit["head_sha256"]
    provenance=read(PRIOR/"audit/feature-provenance.json")
    root=Path(provenance["cache"])
    expected=audit["upstream_features"]
    assert digest(TRANSFER/"checkpoints/audio_visual.pt")==expected["checkpoint_sha256"]
    assert digest(TRANSFER/"checkpoints/oxford_visual_frontend.pt")==expected["visual_features"]["checkpoint_sha256"]
    assert digest(AI/"third_party/olkavs/configs/inference.yaml")==expected["config_sha256"]
    source={r["id"]:r for r in rows(PRIOR/"audit/source-index.jsonl")}
    table={}
    for suffix,rec in provenance["sources"].items():
        bundle=root/("phone_av_"+suffix)
        cache=root/("phone_av_features_"+suffix)
        assert read(cache/"meta.json")==rec["metadata"]
        assert rec["manifest"]==digest(bundle/"manifest.jsonl")==rec["metadata"]["manifest_sha256"]
        for key in ("checkpoint_sha256","config_sha256"):
            assert rec["metadata"][key]==expected[key]
        assert rec["metadata"]["visual_features"]["checkpoint_sha256"]==expected["visual_features"]["checkpoint_sha256"]
        for name in ("manifest","exclusions"):
            for r in rows(bundle/(name+".jsonl")):
                rid=r["id"]
                assert rid not in table and all(r[k]==v for k,v in source[rid].items())
                table[rid]=cache/(rid+".npy") if name=="manifest" else r["preparation_exclusion"]
    packed=read(PRIOR/"labels/meta.json")
    assert packed["manifest_sha256"]==digest(PRIOR/"labels/manifest.jsonl")
    prior_idx={r["id"]:r for r in rows(PRIOR/"labels/manifest.jsonl")}
    old=np.memmap(PRIOR/"av-cache/features.f32",dtype=np.float32,mode="r",shape=(packed["packed_frames"],256))
    assert old.nbytes==(PRIOR/"av-cache/features.f32").stat().st_size
    output=EXP/"av-cache/features.f32"
    index={}
    offset=0
    with output.with_suffix(".tmp").open("wb") as f:
        for rid in source:
            item=table.get(rid)
            if isinstance(item,str):
                index[rid]={"reason":item}
                continue
            if rid in prior_idx:
                r=prior_idx[rid]
                mat=old[r["offset"]:r["offset"]+r["frames"]]
            else:
                path=item or PRIOR/"features"/(rid+".npy")
                if not path.exists():
                    index[rid]={"reason":"no_prepared_media"}
                    continue
                mat=np.load(path,allow_pickle=False)
            assert mat.ndim==2 and mat.shape[1]==256 and mat.dtype==np.float32 and np.isfinite(mat).all(),rid
            index[rid]={"frames":len(mat),"offset":offset}
            mat.tofile(f)
            offset+=len(mat)
    output.with_suffix(".tmp").replace(output)
    save(EXP/"av-cache/index.json",index)
    save(EXP/"av-cache/meta.json",{"frames":offset,"packed_sha256":digest(output),"source_index_sha256":digest(PRIOR/"audit/source-index.jsonl"),"original_cache_metadata":provenance})
    print(len(index),offset,flush=True)
if __name__=="__main__":
    main()
