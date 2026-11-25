"""Gate-verified release snapshot: how WAS gets a release list without running MalBom-rag's scripts.

MalBom-rag runs its existing release gate (scripts/coach_evidence.py: release_tools.validate +
evidence.make_context) and exports the surviving curated records plus the manifest as one JSON
file, the same way WAS's app/analysis/released.json is produced from stage-1 make_context.
WAS loads that file with load_release_snapshot() on every call and never reads enabled.json.

The digest detects accidental edits and records/manifest drift. It is NOT a signature: whoever can
write the file can write a matching digest. Protect the file like any other release artefact.
"""
from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping

from . import retriever as er
from .pilot import PilotNotEnabled

SNAPSHOT_SCHEMA = "coach-release.v1"
MODES = ("public", "internal_pilot")


def _canonical(records, manifest) -> bytes:
    return json.dumps({"records": records, "manifest": manifest}, ensure_ascii=False,
                      sort_keys=True, separators=(",", ":")).encode("utf-8")


def snapshot_digest(records: list, manifest: list) -> str:
    return hashlib.sha256(_canonical(records, manifest)).hexdigest()


def build_snapshot(*, mode: str, stage: str, records: list, chunk_ids: list) -> dict:
    """Used by MalBom-rag after the gate passed. Records must already be gate-filtered."""
    if mode not in MODES:
        raise er.EvidenceDataError("unknown snapshot mode")
    recs = sorted(json.loads(json.dumps(records)), key=lambda r: (r["evidence_id"], r["version"]))
    manifest = [[r["evidence_id"], r["version"]] for r in recs]
    er.EvidenceStore(recs)  # refuse to export malformed records
    return {"schema": SNAPSHOT_SCHEMA, "mode": mode, "stage": stage, "public": mode == "public",
            "gate": {"checked_by": "scripts/release_tools.py validate + scripts/evidence.py make_context",
                     "chunk_ids": sorted(chunk_ids)},
            "records": recs, "manifest": manifest, "digest": snapshot_digest(recs, manifest)}


def load_release_snapshot(data, *, allow_internal_pilot: bool = False):
    """Return a FRESH (store, manifest). Raises EvidenceDataError / PilotNotEnabled; callers fail closed."""
    if isinstance(data, (str, bytes)):
        data = json.loads(data)
    if not isinstance(data, Mapping) or data.get("schema") != SNAPSHOT_SCHEMA:
        raise er.EvidenceDataError("coach-release.v1 mapping required")
    mode = data.get("mode")
    if mode not in MODES:
        raise er.EvidenceDataError("unknown snapshot mode")
    if mode == "internal_pilot" and allow_internal_pilot is not True:
        raise PilotNotEnabled("internal pilot snapshot requires allow_internal_pilot=True")
    if data.get("public") is not (mode == "public"):
        raise er.EvidenceDataError("snapshot public flag disagrees with mode")
    recs, manifest = data.get("records"), data.get("manifest")
    if not isinstance(recs, list) or not isinstance(manifest, list):
        raise er.EvidenceDataError("records and manifest lists required")
    if data.get("digest") != snapshot_digest(recs, manifest):
        raise er.EvidenceDataError("snapshot digest mismatch")
    store = er.EvidenceStore(recs)
    pairs = {tuple(p) for p in manifest if isinstance(p, list) and len(p) == 2}
    if len(pairs) != len(manifest) or pairs != {(r["evidence_id"], r["version"]) for r in recs}:
        raise er.EvidenceDataError("manifest does not match records")
    if any(not isinstance(v, str) or not v for _, v in pairs):  # bare ids never enable every version
        raise er.EvidenceDataError("manifest entries need an explicit version")
    return store, er.ReleaseManifest(frozenset(pairs))
