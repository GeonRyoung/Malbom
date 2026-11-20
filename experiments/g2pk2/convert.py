from common import EXP, rows, line, save
from pronunciation import PRIOR, normalize
from concurrent.futures import ProcessPoolExecutor
from importlib.metadata import version

def init():
    from g2pk2 import G2p
    from mecab import MeCab
    class LocalG2p(G2p):
        # Use the upstream POS interface with python-mecab-ko's native Windows wheel.
        def check_mecab(self):
            assert MeCab is not None
        def get_mecab(self):
            return MeCab()
    global converter
    converter=LocalG2p()
    assert converter.mecab.pos("학교에서")

def apply(source):
    try:
        return {"input":source,"output":converter(source,descriptive=False,group_vowels=False)}
    except Exception as err:
        return {"input":source,"error":type(err).__name__+": "+str(err)}

if __name__=="__main__":
    from multiprocessing import freeze_support
    freeze_support()
    texts=set()
    for r in rows(PRIOR/"audit/source-index.jsonl"):
        chunks,_,bad=normalize(r["text"])
        if not bad:
            for chunk in chunks:
                texts.add(chunk)
                texts.update(chunk.split())
    for gold in rows(PRIOR/"audit/gold-benchmark.jsonl"):
        texts.add(gold["target_underlying"].strip())
    texts.update(["효과","효꽈","맛있다","맛있어요","열심히","아","앙"])
    p=EXP/"audit/raw-g2pk2.jsonl"
    with ProcessPoolExecutor(max_workers=6,initializer=init) as pool, p.open("w",encoding="utf8") as stream:
        for i,record in enumerate(pool.map(apply,sorted(texts),chunksize=96),1):
            stream.write(line(record))
            if i%5000==0:
                stream.flush()
                print(i,len(texts),flush=True)
    save(EXP/"audit/engine.json",{"package":version("g2pk2"),"mecab":version("python-mecab-ko"),"dictionary":version("python-mecab-ko-dic"),"unique_inputs":len(texts),"descriptive":False,"group_vowels":False,"backend":"python-mecab-ko via POS constructor override; upstream G2p.__call__ unchanged"})
