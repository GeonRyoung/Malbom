"""Contextual rule snapshot from the trained experiment, labels.py."""
from labels import compatible, RULE
from collections import defaultdict
from functools import lru_cache
import re

def make_processor(raw,lex,engine):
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
    return process
