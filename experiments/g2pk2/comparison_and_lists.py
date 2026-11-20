from collections import Counter
from common import EXP, read, rows, line, save
from pronunciation import PRIOR, encode
import convert

def main():
    cached={r["input"]:r for r in rows(EXP/"audit/raw-g2pk2.jsonl")}
    earlier=list(rows(PRIOR/"g2pk-comparison/words.jsonl"))
    missing={r["word"] for r in earlier if r["dictionary"] and r["word"] not in cached}
    if missing:
        convert.init()
        for word in missing:
            cached[word]=convert.apply(word)
    totals=Counter()
    examples=[]
    for r in earlier:
        if not r["dictionary"]:
            continue
        w=r["word"]
        old=r["g2pk"] in r["dictionary"]
        new=cached[w].get("output") in r["dictionary"]
        totals.update({"dictionary_types":1,"dictionary_tokens":r["count"],"g2pk_type_match":int(old),"g2pk2_type_match":int(new),"g2pk_token_match":r["count"]*old,"g2pk2_token_match":r["count"]*new})
        if not (old and new):
            examples.append({**r,"g2pk2":cached[w].get("output"),"g2pk2_matches_dictionary":new})
    counts=Counter()
    with (EXP/"audit/g2pk2-gold.jsonl").open("w",encoding="utf8") as f:
        for r in rows(PRIOR/"audit/gold-benchmark.jsonl"):
            t=r["target_underlying"].strip()
            out=cached[t].get("output","")
            def phones(s):
                return [p for w in s.split() for p in encode(w)]
            try:
                correct=phones(out)==phones(r["target_surface"])
            except ValueError:
                correct=False
            counts["n"]+=1
            counts["match"]+=int(correct)
            f.write(line({"expression":t,"reference":r["target_surface"],"g2pk2":out,"matches":correct,"rule":r["rule"]}))
    save(EXP/"audit/converter-benchmark.json",{"isolated_word_krdict":totals,"author_test":counts})
    with (EXP/"audit/dictionary-mismatches.md").open("w",encoding="utf8") as f:
        f.write("# 단독 어절의 사전 불일치\n\n두 변환기 중 하나 이상이 사전의 어느 후보와도 일치하지 않은 어절이다. 출현은 전체 원문 기준이다. 동형이의어·조사 결합·다른 품사를 포함하므로 이 표의 불일치가 그대로 발화 오류율이 되지는 않는다.\n\n| 어절 | g2pK 0.9.4 | g2pk2 0.0.3 | 사전 후보 | 출현 |\n|---|---|---|---|---:|\n")
        for r in sorted(examples,key=lambda r:-r["count"]):
            f.write(f"| {r['word']} | {r['g2pk']} | {r['g2pk2']} | {' / '.join(r['dictionary'])} | {r['count']} |\n")
    # Include all alternatives actually offered for utterances with media, with sentence-context examples.
    applied={}
    for r in rows(EXP/"labels/manifest.jsonl"):
        for v in r["variants"]:
            key=(v["word"],tuple(v["forms"]))
            row=applied.setdefault(key,{"counts":Counter(),"id":r["id"],"text":r["text"],"sources":v["sources"]})
            row["counts"][r["split"]]+=1
    m=EXP/"lexicon/accepted-in-evaluation.md"
    with m.open("w",encoding="utf8") as f:
        f.write("# 모델 평가에서 인정하는 복수 발음\n\n입력 어절·문장 문맥별 후보를 묶었다. ‘학습’ 열은 대표 라벨로 학습한 문장에 해당 어절·후보 묶음이 나타난 횟수다. 검증과 테스트는 후보 조합 중 문장 전체 음소 편집 거리가 가장 작은 조합을 사용한다. 앞뒤 어절에서 이어진 발음은 해당 사례 문맥에서만 적용한다. 근거 자료는 국립국어원 한국어기초사전과 표준 발음법이다.\n\n| 입력 | 학습 대표 발음 | 추가 허용 발음 | 학습 | 검증 | 테스트 | 발화 예시 ID | 근거 |\n|---|---|---|---:|---:|---:|---|---|\n")
        for (word,forms),row in sorted(applied.items(),key=lambda x:(-sum(x[1]["counts"].values()),x[0])):
            c=row["counts"]
            links=" · ".join(f"[{i}]({s})" for i,s in enumerate(row["sources"],1))
            f.write(f"| {word} | {forms[0]} | {' / '.join(forms[1:])} | {c['train']} | {c['validation']} | {c['test']} | {row['id']} | {links} |\n")
        f.write("\n[한국어기초사전 XML 저작권과 출처](https://github.com/spellcheck-ko/korean-dict-nikl-krdict/tree/e7249562dca526461a347eb2cc5a2e67a17c4488) · [CC BY-SA 2.0 KR](https://creativecommons.org/licenses/by-sa/2.0/kr/)\n")
    print(totals,counts,"applied",len(applied),flush=True)
if __name__=="__main__":
    main()
