from collections import Counter, defaultdict
import re
from common import EXP, rows, save, line
from pronunciation import PRIOR, encode
import xml.etree.ElementTree as ET

BASE_URL="https://krdict.korean.go.kr/kor/dicSearch/SearchView?ParaWordNo="
EFFECT="https://www.korean.go.kr/front/mcfaq/mcfaqView.do?mcfaq_seq=8491&mn_id=182"
TASTE="https://www.korean.go.kr/front/onlineQna/onlineQnaView.do?mn_id=27&pageIndex=1&qna_seq=332200"
TASTEN="https://www.korean.go.kr/front/onlineQna/onlineQnaView.do?mn_id=73&pageIndex=1&qna_seq=335997"
RULE="https://korean.go.kr/kornorms/m/m_regltn.do?regltn_code=0002"

def entries(path):
    # The XML snapshot has malformed markup in example sentences; parse lexical forms only.
    with path.open("rb") as f:
        frag=[]
        for b in f:
            s=b.lstrip()
            if s.startswith(b"<LexicalEntry "):
                frag=[b]
            elif frag and (s.startswith(b"<Sense ") or s.startswith(b"</LexicalEntry>")):
                yield ET.fromstring(b"".join(frag)+b"</LexicalEntry>")
                frag=[]
            elif frag:
                frag.append(b)

def vals(node,key):
    return [n.get("val","") for n in node.findall(f"feat[@att='{key}']")]

def build():
    words=Counter(w for r in rows(PRIOR/"audit/source-index.jsonl") for w in re.findall("[가-힣]+",r["text"]))
    lex=defaultdict(dict)
    for path in sorted((PRIOR/"upstream/krdict").glob("*.xml")):
        for e in entries(path):
            lem=e.find("Lemma")
            if lem is None or not vals(lem,"writtenForm"):
                continue
            lemma=vals(lem,"writtenForm")[0]
            eid=e.get("val")
            def add(form,prons):
                if not re.fullmatch("[가-힣]+",form):
                    return
                data=lex[form].setdefault(eid,{"lemma":lemma,"pos":next(iter(vals(e,"partOfSpeech")),""),"forms":[],"source":BASE_URL+eid})
                for p in prons:
                    p=p.replace("ː","").replace(":","").strip()
                    try:
                        encode(p)
                    except ValueError:
                        continue
                    if p not in data["forms"]:
                        data["forms"].append(p)
            add(lemma,[])
            for wf in e.findall("WordForm"):
                if "발음" in vals(wf,"type"):
                    add(lemma,vals(wf,"pronunciation"))
                for part in [wf,*wf.findall("FormRepresentation")]:
                    for form in vals(part,"writtenForm"):
                        add(form,vals(part,"pronunciation"))
    overrides={
        "효과":(["효과","효꽈"],EFFECT),"효과가":(["효과가","효꽈가"],EFFECT),
        "맛있다":(["마딛따","마싣따"],RULE),"멋있다":(["머딛따","머싣따"],RULE),
        "맛있어요":(["마디써요","마시써요"],TASTE),"맛있어":(["마디써","마시써"],TASTE),
        "맛있습니다":(["마딛씀니다","마싣씀니다"],TASTE),"맛있는":(["마딘는","마신는"],TASTEN)}
    for word,(forms,url) in overrides.items():
        lex[word]={"NIKL":{"lemma":word if word!="효과가" else "효과","forms":forms,"pos":"확인 어형","source":url}}
    folder=EXP/"lexicon"
    targets={}
    with (folder/"all-entry-variants.jsonl").open("w",encoding="utf8") as allv,(folder/"corpus-variants.md").open("w",encoding="utf8") as md:
        md.write("# 대본의 복수 허용 발음\n\n한국어기초사전 2019년 XML의 동일 항목·활용형 발음 및 국립국어원 보완 자료. 개별 항목 안의 후보를 묶었다. 발생 수는 원문 한글 어절의 정확 일치 횟수다. 효과가는 효과에 주격 조사 가를 붙인 형태다. 장음 길이는 모델 음소에 포함되지 않는다. ‘문맥 검토’ 항목은 의미를 결정하기 전에는 자동 적용하지 않는다.\n\n| 표기 | 허용 발음 | 원문 횟수 | 적용 | 근거 |\n|---|---|---:|---|---|\n")
        for word,records in sorted(lex.items(),key=lambda x:(-words[x[0]],x[0])):
            sets={frozenset(d["forms"]) for d in records.values()}
            safe=len(sets)==1 and bool(next(iter(sets)))
            forms=next(iter(records.values()))["forms"] if safe else []
            if word in words or word in overrides:
                targets[word]={"forms":forms,"entries":records,"ambiguous":len(sets)>1}
            for key,d in records.items():
                if len(d["forms"])<2:
                    continue
                allv.write(line({"word":word,"entry":key,**d,"count":words[word],"automatic":safe}))
                if word in words or word in overrides:
                    md.write(f"| {word} | {' / '.join(d['forms'])} | {words[word]} | {'사용' if safe else '문맥 검토'} | [근거]({d['source']}) |\n")
        md.write("\n국립국어원 한국어기초사전. 사전 발음 목록의 출처 및 이용 조건은 [XML 배포처](https://github.com/spellcheck-ko/korean-dict-nikl-krdict/tree/e7249562dca526461a347eb2cc5a2e67a17c4488)와 [CC BY-SA 2.0 KR](https://creativecommons.org/licenses/by-sa/2.0/kr/)을 따른다.\n")
    save(folder/"corpus-lexicon.json",targets)
    print("lexicon",len(lex),len(targets),flush=True)
if __name__=="__main__":
    build()
