"""Opaque, purpose-separated handles backed by the existing WAS secret."""

import json

from app.core.institution import secret_digest


def handle(purpose, *values):
    return secret_digest("coach:" + purpose, json.dumps(values, ensure_ascii=True))[:32]


def evidence_ref(scope, citation, sentence, source):
    return handle(
        "evidence",
        scope.result_id,
        scope.syllable_ref,
        citation.evidence_id,
        citation.version,
        citation.sentence_id,
        sentence,
        source,
    )
