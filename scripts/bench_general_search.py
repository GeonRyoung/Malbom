#!/usr/bin/env python3
"""Benchmark: exact / keyword vs semantic vs hybrid public-reference search (internal pilot).

Held-out protocol: thresholds/weights are tuned ONLY on split=dev (utility: +1 correct source,
-3 wrong source, -3 false answer on an unsupported question); everything reported as the result is
split=test, measured by calling GeneralSearch.search() live (so latency includes embedding).

Two index scenarios:
  real2    the two real pilot clauses only (제18·19항). What the pilot has today.
  full10   those plus 8 clearly-labelled synthetic fixture documents (evaluation only), so that
           retrieval has real distractors. Fixture text is team-written and not verified.

Usage (from the merged MalBom-rag tree, see run-tests.sh / bench.sh):
  python scripts/bench_general_search.py --models MODEL [MODEL ...] --cache-dir DIR --out results.json
A model that is not cached locally is reported as unavailable; nothing is downloaded here.
"""
from __future__ import annotations

import argparse
import itertools
import json
import os
import platform
import statistics
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "coach", "src"))

from malbom_coach_evidence import general_search as gs  # noqa: E402

FIX = os.path.join(HERE, "..", "tests", "fixtures", "coach")
U_OK, U_BAD = 1.0, -3.0


def outcome(res_status, top_id, gold):
    answered = res_status == "answer"
    if gold is None:
        return "false_answer" if answered else "correct_abstain"
    if not answered:
        return "missed"
    return "correct" if top_id == gold else "wrong_source"


def utility(outs):
    return sum(U_OK if o == "correct" else U_BAD if o in ("wrong_source", "false_answer") else 0.0
               for o in outs)


def summarize(rows):
    """rows: [{kind, gold, out, rank_ids}]"""
    sup = [r for r in rows if r["gold"] is not None]
    uns = [r for r in rows if r["gold"] is None]
    c = lambda lst, o: sum(1 for r in lst if r["out"] == o)  # noqa: E731
    hit1 = sum(1 for r in sup if r["rank_ids"][:1] == [r["gold"]])
    hit3 = sum(1 for r in sup if r["gold"] in r["rank_ids"][:3])
    fa_kind: dict = {}
    for r in uns:
        if r["out"] == "false_answer":
            fa_kind[r["kind"]] = fa_kind.get(r["kind"], 0) + 1
    return {
        "n_supported": len(sup), "n_unsupported": len(uns),
        "correct_source": c(sup, "correct"), "wrong_source": c(sup, "wrong_source"),
        "missed": c(sup, "missed"),
        "false_answer": c(uns, "false_answer"), "correct_abstain": c(uns, "correct_abstain"),
        "source_hit_at_answer": round(c(sup, "correct") / len(sup), 4) if sup else None,
        "false_answer_rate": round(c(uns, "false_answer") / len(uns), 4) if uns else None,
        "rank_hit_at1": round(hit1 / len(sup), 4) if sup else None,
        "rank_hit_at3": round(hit3 / len(sup), 4) if sup else None,
        "false_answer_by_kind": fa_kind,
    }


def wilson(k, n, z=1.96):
    if not n:
        return None
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * ((p * (1 - p) / n + z * z / (4 * n * n)) ** 0.5) / d
    return [round(max(0.0, c - h), 3), round(min(1.0, c + h), 3)]


def auc(pos, neg):
    """P(score of a correctly-ranked supported question > score of an unsupported one)."""
    if not pos or not neg:
        return None
    wins = sum((p > n) + 0.5 * (p == n) for p in pos for n in neg)
    return round(wins / (len(pos) * len(neg)), 4)


def pct(xs, p):
    xs = sorted(xs)
    return round(xs[min(len(xs) - 1, int(round(p / 100 * (len(xs) - 1))))], 3) if xs else None


def cand_thresholds(tops):
    s = sorted(set(round(t, 6) for t in tops))
    mids = [(a + b) / 2 for a, b in zip(s, s[1:])]
    return sorted(set(s + mids + [s[-1] + 1e-3]))


def tune(mode, doc_ids, dev, sig):
    """Grid search on dev signals only. Returns best SearchConfig fields for this mode."""
    best, best_key = None, None
    def score(cfg):
        outs = []
        for q in dev:
            ranked, ok, _ = gs.decide(mode, doc_ids, sig[q["id"]]["alias"], sig[q["id"]]["lex"],
                                      sig[q["id"]].get("sem"), cfg)
            outs.append(outcome("answer" if ok else "abstain", ranked[0][0], q["g"]))
        return utility(outs)
    margins = (0.0, 0.01, 0.02, 0.05, 0.1)
    if mode == "keyword":
        tops = [max(sig[q["id"]]["lex"].values()) for q in dev]
        grid = [dict(keyword_threshold=t, keyword_margin=m) for t in cand_thresholds(tops) for m in margins]
    elif mode == "semantic":
        tops = [max(sig[q["id"]]["sem"].values()) for q in dev]
        grid = [dict(semantic_threshold=t, semantic_margin=m) for t in cand_thresholds(tops) for m in margins]
    else:
        grid = []
        for w in (0.3, 0.5, 0.7, 0.85):
            tops = [max(w * sig[q["id"]]["sem"][i] + (1 - w) * sig[q["id"]]["lex"][i] for i in doc_ids)
                    for q in dev]
            for t in cand_thresholds(tops):
                for m in margins:
                    for ml in (0.0, 0.05, 0.1, 0.2):
                        grid.append(dict(hybrid_weight=w, hybrid_threshold=t, hybrid_margin=m,
                                         hybrid_min_lex=ml))
    for g in grid:
        cfg = gs.SearchConfig(**g)
        u = score(cfg)
        # tie-break toward conservative (higher thresholds / margins / anchors), then smaller weight
        key = (u, g.get("keyword_threshold", g.get("semantic_threshold", g.get("hybrid_threshold"))),
               g.get("keyword_margin", g.get("semantic_margin", g.get("hybrid_margin"))),
               g.get("hybrid_min_lex", 0.0))
        if best_key is None or key > best_key:
            best_key, best = key, g
    return best, best_key[0]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", nargs="*", default=[])
    ap.add_argument("--cache-dir", default=None)
    ap.add_argument("--out", default=None)
    ap.add_argument("--qdrant", action="store_true", help="also verify the Qdrant local store")
    ns = ap.parse_args()

    real = gs.load_pilot_reference_docs(None, allow_internal_pilot=True)
    fx = gs.load_fixture_docs(os.path.join(FIX, "general_fixture_docs.json"), allow_fixture=True)
    scenarios = {"real2": real, "full10": real + fx}
    with open(os.path.join(FIX, "general_search_eval.json"), encoding="utf-8") as fh:
        questions = json.load(fh)["questions"]

    report = {"schema": "general-search-bench.v1", "python": platform.python_version(),
              "cpu_count": os.cpu_count(), "questions": {s: sum(1 for q in questions if q["split"] == s)
                                                         for s in ("dev", "test")},
              "models": {}, "scenarios": {}, "notes": []}
    embedders = {}
    for m in ns.models:
        t = time.perf_counter()
        try:
            e = gs.FastEmbedEmbedder(m, cache_dir=ns.cache_dir)
            e.embed_queries(["워밍업"])  # load + warm
            embedders[m] = e
            report["models"][m] = {"available": True, "load_warm_s": round(time.perf_counter() - t, 2)}
        except gs.SemanticUnavailable as ex:
            report["models"][m] = {"available": False, "error": str(ex)[:200]}
    if not embedders:
        report["notes"].append("NO semantic embedding model available: semantic/hybrid not measured.")

    for sname, docs in scenarios.items():
        ids = [d.doc_id for d in docs]
        qs = [dict(q, g=(q["gold"] if q["gold"] in ids else None)) for q in questions]
        by = {s: [q for q in qs if q["split"] == s] for s in ("dev", "test")}
        base = gs.GeneralSearch(docs, allow_fixture=True)
        sc = {"n_docs": len(docs), "methods": {}}
        # cached signals (for tuning only)
        sig_lex = {q["id"]: {"alias": base._alias_doc(q["q"]), "lex": dict(base.lex.scores(q["q"]))}
                   for q in qs}
        plans = [("exact", None), ("keyword", None)] + [(m, e) for m in ("semantic", "hybrid") for e in embedders.values()]
        for mode, emb in plans:
            mname = mode if emb is None else f"{mode}:{emb.name}"
            cfg_fields, dev_u = {}, None
            gsrch = base
            if emb is not None:
                gsrch = gs.GeneralSearch(docs, embedder=emb, allow_fixture=True)
                sig = {}
                for q in qs:
                    sem = dict(gsrch.store.query(emb.embed_queries([q["q"]])[0], len(docs)))
                    sig[q["id"]] = dict(sig_lex[q["id"]], sem=sem)
            else:
                sig = sig_lex
            if mode in ("keyword", "semantic", "hybrid"):
                cfg_fields, dev_u = tune(mode, ids, by["dev"], sig)
                gsrch.config = gs.SearchConfig(**cfg_fields)
            res_by_split = {}
            for split in ("dev", "test"):
                rows, lats = [], []
                for q in by[split]:
                    r = gsrch.search(q["q"], mode=mode)
                    ranked_ids = [i for i, _ in r.ranked]
                    rows.append({"kind": q["kind"], "gold": q["g"], "id": q["id"], "ranked": ranked_ids,
                                 "rank_ids": ranked_ids,
                                 "out": outcome(r.status, ranked_ids[0] if ranked_ids else None, q["g"])})
                    lats.append(r.latency_ms)
                # consistency: offline decide() on cached signals == live search
                for q, row in zip(by[split], rows):
                    ranked, ok, _ = gs.decide(mode, ids, sig[q["id"]]["alias"], sig[q["id"]]["lex"],
                                              sig[q["id"]].get("sem"), gsrch.config)
                    assert outcome("answer" if ok else "abstain", ranked[0][0], q["g"]) == row["out"], q["id"]
                s = summarize(rows)
                tops = {}
                for q in by[split]:
                    ranked, _, _ = gs.decide(mode, ids, sig[q["id"]]["alias"], sig[q["id"]]["lex"],
                                             sig[q["id"]].get("sem"), gsrch.config)
                    tops[q["id"]] = ranked[0][1]
                pos = [tops[r["id"]] for r in rows if r["gold"] is not None and r["rank_ids"][:1] == [r["gold"]]]
                neg = [tops[r["id"]] for r in rows if r["gold"] is None]
                s["answerability_auc"] = auc(pos, neg)   # threshold-free separability of top score
                s["ci95_source_hit_at_answer"] = wilson(s["correct_source"], s["n_supported"])
                s["ci95_false_answer_rate"] = wilson(s["false_answer"], s["n_unsupported"])
                s["bad_answers"] = s["false_answer"] + s["wrong_source"]
                if split == "test":
                    s["rows"] = [{"id": r["id"], "kind": r["kind"], "gold": r["gold"], "out": r["out"],
                                  "top": r["rank_ids"][:1], "top_score": round(tops[r["id"]], 4)} for r in rows]
                s["latency_ms"] = {"p50": pct(lats, 50), "p95": pct(lats, 95), "mean": round(statistics.mean(lats), 3)}
                res_by_split[split] = s
            sc["methods"][mname] = {"config": cfg_fields, "dev_utility": dev_u,
                                    "dev": res_by_split["dev"], "test": res_by_split["test"],
                                    "index_build_ms": round(gsrch.index_build_ms, 1)}
            if mode == "exact":
                sc["methods"][mname]["note"] = "alias (제N항) only; everything else abstains"
        report["scenarios"][sname] = sc

    if ns.qdrant and embedders:
        e = next(iter(embedders.values()))
        a = gs.GeneralSearch(scenarios["full10"], embedder=e, allow_fixture=True)
        b = gs.GeneralSearch(scenarios["full10"], embedder=e, store=gs.QdrantStore(), allow_fixture=True)
        diffs, same_top = [], 0
        tq = [q for q in questions if q["split"] == "test"]
        for q in tq:
            va = dict(a.store.query(e.embed_queries([q["q"]])[0], 10))
            vb = dict(b.store.query(e.embed_queries([q["q"]])[0], 10))
            diffs.append(max(abs(va[k] - vb[k]) for k in va))
            same_top += max(va, key=va.get) == max(vb, key=vb.get)
        report["qdrant_local_parity"] = {"model": e.name, "questions": len(tq),
                                         "max_abs_cosine_diff": round(max(diffs), 6),
                                         "same_top1": same_top}
    text = json.dumps(report, ensure_ascii=False, indent=2)
    if ns.out:
        with open(ns.out, "w", encoding="utf-8") as fh:
            fh.write(text + "\n")
    print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
