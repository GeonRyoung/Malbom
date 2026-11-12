"""Corpus PER, CTC greedy decoding and phone confusions; no ML dependencies."""

from collections import Counter, defaultdict


def greedy_decode(frame_ids, blank_id=0):
    result, previous = [], None
    for token in frame_ids:
        if token != previous and token != blank_id:
            result.append(token)
        previous = token
    return result


def align_phones(reference, hypothesis):
    """Levenshtein alignment; None denotes an insertion/deletion, never CTC blank."""
    n, m = len(reference), len(hypothesis)
    costs = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n + 1):
        costs[i][0] = i
    for j in range(m + 1):
        costs[0][j] = j
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            costs[i][j] = min(
                costs[i - 1][j - 1] + (reference[i - 1] != hypothesis[j - 1]),
                costs[i - 1][j] + 1, costs[i][j - 1] + 1,
            )
    pairs, i, j = [], n, m
    while i or j:
        if i and j and costs[i][j] == (
            costs[i - 1][j - 1] + (reference[i - 1] != hypothesis[j - 1])
        ):
            pairs.append((reference[i - 1], hypothesis[j - 1]))
            i, j = i - 1, j - 1
        elif i and costs[i][j] == costs[i - 1][j] + 1:
            pairs.append((reference[i - 1], None))
            i -= 1
        else:
            pairs.append((None, hypothesis[j - 1]))
            j -= 1
    return list(reversed(pairs))


def summarize_counts(counts):
    if not counts["reference_phones"]:
        raise ValueError("PER requires at least one reference phone")
    result = dict(counts)
    result["per"] = (
        counts["substitutions"] + counts["deletions"] + counts["insertions"]
    ) / counts["reference_phones"]
    result["blank_ratio"] = counts["blank_frames"] / counts["frames"]
    result["mean_prediction_length"] = counts["hypothesis_phones"] / counts["samples"]
    return result


class PhoneMetrics:
    """Only compares reference labels to recognizer output; not pronunciation diagnosis."""

    def __init__(self, blank_id=0):
        self.blank_id = blank_id
        self.counts = Counter()
        self.speakers = defaultdict(Counter)
        self.confusions = Counter()

    def update(self, reference, frame_ids, *, speaker_id, output_length=None):
        if not reference or self.blank_id in reference or None in reference:
            raise ValueError("reference phones must be nonempty and exclude blank/None")
        if not speaker_id:
            raise ValueError("speaker_id is required for speaker-level metrics")
        length = len(frame_ids) if output_length is None else output_length
        if (
            not isinstance(length, int) or isinstance(length, bool)
            or not 0 < length <= len(frame_ids)
        ):
            raise ValueError("output_length must be a positive valid frame count")
        frames = frame_ids[:length]
        hypothesis = greedy_decode(frames, self.blank_id)
        counts = Counter({
            "samples": 1, "reference_phones": len(reference),
            "hypothesis_phones": len(hypothesis), "frames": len(frames),
            "blank_frames": sum(token == self.blank_id for token in frames),
            "substitutions": 0, "deletions": 0, "insertions": 0,
        })
        for expected, observed in align_phones(reference, hypothesis):
            self.confusions[(expected, observed)] += 1
            if expected is None:
                counts["insertions"] += 1
            elif observed is None:
                counts["deletions"] += 1
            elif expected != observed:
                counts["substitutions"] += 1
        self.counts.update(counts)
        self.speakers[speaker_id].update(counts)

    def summary(self):
        return summarize_counts(self.counts)

    def speaker_rows(self):
        return [{"speaker_id": key, **summarize_counts(counts)}
                for key, counts in sorted(self.speakers.items())]

    def confusion_rows(self):
        return [{"reference": "<inserted>" if ref is None else str(ref),
                 "observed": "<deleted>" if hyp is None else str(hyp), "count": count}
                for (ref, hyp), count in self.confusions.most_common()]
