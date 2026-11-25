"""Bind Grace's structured retriever to a fresh, WAS-authorized Share."""

from app.coach.coach_graph import Citation, Evidence


def grace_lookup(load_report, load_release, retrieve_evidence):
    """Build LookupEvidence; it is called only after the graph's audience gate.

    load_report(scope) reads the validated assessment bound to that WAS result,
    utterance and revision. load_release() obtains a fresh (store, manifest).
    retrieve_evidence is Grace's structured function (not free-text invoke).
    """

    def lookup(share):
        if share.assessment != "SYLLABLE_DIFFERENCE" or not share.allowed:
            return ()
        scope = share.scope
        report = load_report(scope)
        if (
            not isinstance(report, dict)
            or report.get("utterance_id") != scope.utterance_id
            or report.get("assessment_source") != "validated_comparison"
            or report.get("assessment") != "difference"
        ):
            return ()
        rows = report.get("differences")
        if not isinstance(rows, list) or not any(
            isinstance(row, dict)
            and row.get("utterance_id") == scope.utterance_id
            and type(row.get("target_char_index")) is int
            and row["target_char_index"] == scope.target_char_index
            and row.get("target_syllable") == scope.target_syllable
            for row in rows
        ):
            return ()
        store, manifest = load_release()
        # A bare ID in a release manifest is not opt-in for every future version.
        pairs = sorted(
            {
                (c.evidence_id, c.version)
                for c in share.allowed
                if (c.evidence_id, c.version) in manifest.entries
            }
        )
        if not pairs:
            return ()
        ref = {
            "target_char_index": scope.target_char_index,
            "target_syllable": scope.target_syllable,
            "problem_code": scope.problem_code,
        }
        result = retrieve_evidence(
            {
                "utterance_id": scope.utterance_id,
                "target_text": report.get("target_text"),
                "assessment_source": "validated_comparison",
                "assessment": "difference",
                "approved_refs": [ref],
                "approved_evidence": [dict(evidence_id=e, version=v) for e, v in pairs],
            },
            store,
            manifest,
            max_per_ref=5,
        )
        if result.status != "ok":
            return ()
        evidence = []
        for doc in result.documents:
            meta = doc.metadata
            key = Citation(meta["evidence_id"], meta["version"], meta["excerpt_id"])
            if (
                key not in share.allowed
                or (key.evidence_id, key.version) not in pairs
                or meta.get("citable") is not True
                or meta.get("utterance_id") != scope.utterance_id
                or any(meta.get(k) != v for k, v in ref.items())
            ):
                continue
            evidence.append(
                Evidence(
                    scope,
                    key,
                    deployed=True,
                    citable=True,
                    excerpt=doc.page_content,
                    source=meta["source_id"],
                    caregiver_intent=meta.get("caregiver_intent"),
                )
            )
        return tuple(evidence)

    return lookup
