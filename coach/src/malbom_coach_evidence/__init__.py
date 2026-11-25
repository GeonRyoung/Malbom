"""MalBom coach evidence: gated, therapist-approved evidence retrieval for the guardian coach.

Import contract (see MalBom-rag/docs/coach-evidence-contract.md):

    from malbom_coach_evidence import (EvidenceStore, ReleaseManifest, retrieve_evidence,
                                       ApprovedEvidenceRetriever, filter_citations,
                                       make_pilot_release_loader, load_release_snapshot)

Nothing is loaded at import time. Internal pilot data is only read by an explicit call with
allow_internal_pilot=True.
"""
from .retriever import (INVALID_REQUEST, NO_EVIDENCE, OK, SCHEMA_VERSION, ApprovedEvidenceRetriever,
                        EvidenceDataError, EvidenceRecord, EvidenceStore, ReleaseManifest,
                        RetrievalRequest, RetrievalResult, SyllableRef, filter_citations,
                        parse_request, retrieve_evidence)
from .pilot import (GATE_STAGE, NOT_REVIEWED_LABEL, PILOT_STAGE, PilotBundle, PilotNotEnabled,
                    derive_gate_inputs, load_internal_pilot, load_pilot, make_pilot_release_loader)
from .snapshot import SNAPSHOT_SCHEMA, build_snapshot, load_release_snapshot, snapshot_digest

__version__ = "0.1.2"
__all__ = [
    "ApprovedEvidenceRetriever", "EvidenceDataError", "EvidenceRecord", "EvidenceStore",
    "GATE_STAGE", "INVALID_REQUEST", "NOT_REVIEWED_LABEL", "NO_EVIDENCE", "OK", "PILOT_STAGE",
    "PilotBundle", "PilotNotEnabled", "ReleaseManifest", "RetrievalRequest", "RetrievalResult",
    "SCHEMA_VERSION", "SNAPSHOT_SCHEMA", "SyllableRef", "build_snapshot", "derive_gate_inputs", "filter_citations",
    "load_internal_pilot", "load_pilot", "load_release_snapshot", "make_pilot_release_loader",
    "parse_request", "retrieve_evidence", "snapshot_digest",
]
