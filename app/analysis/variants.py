from itertools import product

from rapidfuzz.distance import Levenshtein


def nearest(row, hypothesis):
    """Exact sentence-level edit distance over independent, whole-word alternatives."""
    ref = row["phone_ids"]
    best = ref
    best_edits = Levenshtein.distance(ref, hypothesis)
    strict = best_edits
    chosen = []
    vs = row["variants"]
    if not best_edits or not vs:
        return best, best_edits, strict, chosen
    for indices in product(*(range(len(v["ids"])) for v in vs)):
        if not any(indices):
            continue
        attempt = []
        pos = 0
        for v, k in zip(vs, indices, strict=False):
            attempt.extend(ref[pos : v["start"]])
            attempt.extend(v["ids"][k])
            pos = v["end"]
        attempt.extend(ref[pos:])
        distance = Levenshtein.distance(attempt, hypothesis, score_cutoff=best_edits - 1)
        if distance < best_edits:
            best, best_edits = attempt, distance
            chosen = [
                {"word_index": v["word_index"], "word": v["word"], "accepted": v["forms"][i]}
                for i, v in zip(indices, vs, strict=False)
                if i
            ]
            if distance == 0:
                break
    return best, best_edits, strict, chosen
