"""Private pilot release loader. No network and no default released corpus."""

import json
from pathlib import Path

from app.coach.evidence_retriever import EvidenceStore, ReleaseManifest, retrieve_evidence
from app.coach.grace_bridge import grace_lookup
from app.coach.ollama_selector import OllamaSelector
from app.core.config import get_settings


def load_release():
    settings = get_settings()
    if not settings.coach_evidence_file or not settings.coach_release_file:
        return EvidenceStore([]), ReleaseManifest(frozenset())
    data = json.loads(Path(settings.coach_release_file).read_text(encoding="utf-8"))
    if data.get("public") is not False or data.get("scope") != "internal_pilot_only":
        raise ValueError("not a private pilot manifest")
    manifest = ReleaseManifest.from_mapping(data, stages=("internal_pilot",))
    return EvidenceStore.from_json_file(settings.coach_evidence_file), manifest


def selector():
    settings = get_settings()
    return (
        OllamaSelector(port=settings.coach_ollama_port) if settings.coach_ollama_enabled else None
    )


def evidence_for(scope, report, approved_refs=None):
    from app.coach.coach_graph import Citation, Share
    from app.coach.selector import MAX_EXCERPT, MAX_OPTIONS

    if scope.syllable_ref is None:
        return ()
    try:
        store, manifest = load_release()
        citations = set()
        for eid, version in sorted(p for p in manifest.entries if p[1]):
            rec = store.get(eid, version)
            if rec and rec.citable and scope.problem_code in rec.problem_codes:
                citations.add(Citation(eid, version, rec.excerpts[0].excerpt_id))
        share = Share("", scope, "SYLLABLE_DIFFERENCE", True, True, True, frozenset(citations))
        lookup = grace_lookup(lambda _: report, lambda: (store, manifest), retrieve_evidence)
        # Narrow to the therapist's exact approved bytes before the retriever's cap.
        if approved_refs is not None:
            from dataclasses import replace

            from app.coach.scopes import evidence_ref

            allowed = set()
            for citation in citations:
                record = store.get(citation.evidence_id, citation.version)
                excerpt = record.excerpts[0]
                if (
                    evidence_ref(
                        scope, citation, excerpt.text, record.source_id, excerpt.caregiver_intent
                    )
                    in approved_refs
                ):
                    allowed.add(citation)
            share = replace(share, allowed=frozenset(allowed))
        return tuple(
            e
            for e in lookup(share)
            if 0 < len(e.excerpt) <= MAX_EXCERPT and e.excerpt.strip() and e.excerpt.isprintable()
        )[:MAX_OPTIONS]
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        return ()
