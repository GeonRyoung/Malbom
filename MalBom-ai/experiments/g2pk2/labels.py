"""Build canonical and alternative phoneme targets, keeping original converter output."""
from collections import Counter, defaultdict
from functools import lru_cache
import re
from common import EXP, rows, read, save, line, digest
from pronunciation import PRIOR, PHONES, encode, normalize
from lexicon import RULE
from mecab import MeCab

LABEL="weak_g2pk2_0.0.3_dictionary_v1"
PACK=EXP/"av-cache"
ID={p:i for i,p in enumerate(PHONES)}
POS={"명사":{"NNG","NNP"},"의존 명사":{"NNB","NNBC"},"대명사":{"NP"},"수사":{"NR"},"동사":{"VV"},"형용사":{"VA"},
     "부사":{"MAG","MAJ"},"관형사":{"MM"},"감탄사":{"IC"},"보조 동사":{"VX"},"보조 형용사":{"VX"}}
def compatible(word,entry,parts):
    if not parts:
        return False
    if entry["pos"]=="확인 어형":
        return True
    lemma=entry["lemma"]
    tags=[p[1].split("+")[0] for p in parts]
    if tags[0] not in POS.get(entry["pos"],set()):
        return False
    if lemma.endswith("다") and tags[0] in {"VV","VA","VX"}:
        return parts[0][0]==lemma[:-1] or (parts[0][2] or "").startswith(lemma[:-1]+"/")
    if lemma==word:
        return len(parts)==1 or (all(t in {"NNG","NNP"} for t in tags) and len(parts)>1)
    return parts[0][0]==lemma and all(t.startswith("J") for t in tags[1:])

def main():
    raw={r["input"]:r for r in rows(EXP/"audit/raw-g2pk2.jsonl")}
    lex=read(EXP/"lexicon/corpus-lexicon.json")
    media=read(PACK/"index.json")
    user_counts=Counter()
    reasons=Counter()
    variants_used=defaultdict(Counter)
    engine=MeCab()
    def project_forms(isolated,ctx,forms):
        if ctx==isolated:
            return forms
        if isolated not in forms or any(len(p)!=len(ctx) for p in [isolated,*forms]):
            return []
        projected=[]
        for form in forms:
            if any(a!=b and a!=c for a,b,c in zip(isolated,form,ctx)):
                return []
            projected.append("".join(b if a!=b else c for a,b,c in zip(isolated,form,ctx)))
        return projected
    @lru_cache(maxsize=40000)
    def process(chunk):
        rec=raw[chunk]
        if "error" in rec:
            raise ValueError(rec["error"])
        outputs=rec["output"].split()
        wrds=chunk.split()
        if len(wrds)!=len(outputs):
            return [(chunk,rec["output"],rec["output"],[],["word_alignment_review"],[],[])]
        morph=engine.parse(chunk)
        byword=defaultdict(list)
        spans=list(re.finditer(r"\S+",chunk))
        idx=0
        for m in morph:
            while idx<len(spans) and m.span.start>=spans[idx].end():
                idx+=1
            if idx<len(spans) and m.span.end<=spans[idx].end():
                byword[idx].append((m.surface,m.feature.pos,m.feature.expression))
        result=[]
        for i,(w,ctx) in enumerate(zip(wrds,outputs)):
            isolated=raw[w].get("output")
            parts=byword[i]
            d=lex.get(w,{}).get("entries",{})
            matched=[v for v in d.values() if compatible(w,v,parts)]
            sets={frozenset(v["forms"]) for v in matched}
            issues=[]
            evidence=[]
            forms=[]
            if len(sets)==1 and matched[0]["forms"]:
                forms=matched[0]["forms"]
                evidence=list(dict.fromkeys(v["source"] for v in matched))
                if isolated not in forms:
                    issues.append("isolated_dictionary_mismatch")
            elif d and not matched:
                issues.append("dictionary_morphology_unresolved")
            elif len(sets)>1:
                issues.append("homograph_review")
            reference_forms=forms.copy()
            forms=project_forms(isolated,ctx,forms) if forms else []
            if reference_forms and not forms:
                issues.append("sentence_context_preserved")
            canon=ctx if not forms or ctx in forms else forms[0]
            if canon!=ctx:
                issues.append("dictionary_corrected")
            alts=[canon]+[v for v in forms if v!=canon]
            # Rule 15 applies to the stem. Preserve the realized ending from this context.
            if parts and parts[0][0] in {"맛있","멋있"} and parts[0][1].split("+")[0]=="VA" and len(canon)>=2 and canon[0] in "마머":
                n=ord(canon[1])-0xac00
                if 0<=n<11172 and n//28%21==20 and n//588 in (3,9):
                    for o in (3,9):
                        v=canon[0]+chr(0xac00+o*588+n%588)+canon[2:]
                        if v not in alts: alts.append(v)
                    evidence.append(RULE)
            if parts and parts[-1][:2]==("의","JKG") and canon[-1] in "의에":
                alts.extend([p[:-1]+ending for p in alts[:] for ending in "의에"])
                evidence.append(RULE)
            result.append((w,ctx,canon,list(dict.fromkeys(alts))[1:],issues,list(dict.fromkeys(evidence)),reference_forms))
        return result
    out=EXP/"labels"
    counts=Counter()
    label_ok=0
    with (out/"all-utterances.jsonl").open("w",encoding="utf8") as ledger,(out/"manifest.jsonl").open("w",encoding="utf8") as manifest,(EXP/"audit/cases.jsonl").open("w",encoding="utf8") as audit:
        for r in rows(PRIOR/"audit/source-index.jsonl"):
            chunks,changes,bad=normalize(r["text"])
            item={**r,"normalized_text":" ".join(chunks),"normalization_changes":changes,"phone_label_source":LABEL}
            def issue(reason,**detail):
                reasons[reason]+=1
                audit.write(line({"id":r["id"],"split":r["split"],"text":r["text"],"reason":reason,**detail}))
            if bad or not chunks:
                item["label_status"]="unresolved_transcription"
                issue(item["label_status"],characters=bad)
            else:
                raw_surface=[raw[x].get("output") for x in chunks]
                item["raw_g2pk2"]=raw_surface
                try:
                    target=[]
                    surfaces=[]
                    variants=[]
                    wi=0
                    for chunk in chunks:
                        for w,ctx,canon,alternatives,flags,sources,ref in process(chunk):
                            start=len(target)
                            tok=[p for sylword in canon.split() for p in encode(sylword)]
                            target.extend(tok)
                            surfaces.append(canon)
                            for flag in flags:
                                issue(flag,word_index=wi,word=w,raw=ctx,isolated=raw.get(w,{}).get("output"),canonical=canon,dictionary=ref,sources=sources)
                            if alternatives:
                                choices=[canon,*alternatives]
                                variants.append({"word_index":wi,"word":w,"start":start,"end":len(target),"forms":choices,"ids":[[ID[p] for p in encode(v)] for v in choices],"sources":sources})
                                variants_used[(w,tuple(choices),tuple(sources))][r["split"]]+=1
                            wi+=1
                    assert target and "<blank>" not in target
                    ids=[ID[p] for p in target]
                    item.update(label_status="ok",surface=" ".join(surfaces),phones=target,phone_ids=ids,variants=variants)
                except (ValueError,KeyError) as err:
                    item["label_status"]="conversion_or_encoding_error"
                    issue(item["label_status"],detail=str(err),raw=raw_surface)
            if item["label_status"]=="ok":
                label_ok+=1
                m=media[r["id"]]
                minimum=len(ids)+sum(a==b for a,b in zip(ids,ids[1:]))
                if "reason" in m:
                    item["media_status"]=m["reason"]
                elif m["frames"]<minimum:
                    item.update(media_status="ctc_length",minimum_frames=minimum,frames=m["frames"])
                else:
                    item.update(media_status="ok",**m)
                    manifest.write(line(item))
                    counts[r["split"]]+=1
                if item["media_status"]!="ok":
                    issue(item["media_status"])
            user_counts[r["split"],item["label_status"],item.get("media_status","-")]+=1
            ledger.write(line(item))
    with (EXP/"lexicon/applied-variants.jsonl").open("w",encoding="utf8") as f:
        for (w,form,src),c in sorted(variants_used.items(),key=lambda v:-sum(v[1].values())):
            f.write(line({"word":w,"forms":form,"sources":src,"occurrences":c}))
    save(out/"meta.json",{"phones":PHONES,"counts":counts,"label_source":LABEL,"blank_id":0,"packed_frames":read(PACK/"meta.json")["frames"],"manifest_sha256":digest(out/"manifest.jsonl"),"label_ok":label_ok,"ledger":[[*k,v] for k,v in user_counts.items()],"audit_counts":reasons})
    print("usable",counts,"labels",label_ok,"issues",reasons,flush=True)
if __name__=="__main__":
    main()
