"""Server-curated intent gate, independent of Qwen and candidate order."""

SUPPORTED_INTENTS = ("summary", "next_step")
CURATED_LABELS = (*SUPPORTED_INTENTS, "irrelevant")


def valid_label(label):
    return type(label) is str and label in CURATED_LABELS


def unique_relevant(intent, candidates):
    """Only a fully classified set with exactly one same-intent row may pass.

    The caller must first authorize scope, release, citation and excerpt bytes.
    Blank/unknown classifications cannot stand in for a negative judgment.
    """
    if intent not in SUPPORTED_INTENTS:
        return None
    winner = None
    for row in candidates:
        label = row.caregiver_intent
        if not valid_label(label):
            return None
        if label == intent:
            if winner is not None:
                return None
            winner = row
    return winner
