"""Versioned, bounded contract for aligned phone pairs and evidence references."""

from typing import Annotated, Literal, Self

from pydantic import Field, model_validator

from app.core.requests import RequestModel

Phone = Annotated[
    str,
    Field(
        pattern=r"^(k0|kk|nn|t0|tt|rr|mm|p0|pp|s0|ss|c0|cc|ch|kh|th|ph|h0|aa|qq|ya|yq|vv|ee|yv|ye|oo|wa|wq|wo|yo|uu|wv|we|wi|yu|xx|xi|ii|kf|nf|tf|ll|mf|pf|ng)$"
    ),
]
Decision = Literal["target_match", "context_allowed", "practice_candidate", "deferred"]


class Observation(RequestModel):
    token: Phone
    start_ms: int | None = Field(default=None, ge=0, le=300000)
    end_ms: int | None = Field(default=None, ge=0, le=300000)
    confidence: float | None = Field(default=None, ge=0, le=1, allow_inf_nan=False)
    uncertain: bool = False

    @model_validator(mode="after")
    def interval(self) -> Self:
        if (self.start_ms is None) != (self.end_ms is None):
            raise ValueError("Both interval bounds are required")
        if self.start_ms is not None and self.start_ms >= self.end_ms:
            raise ValueError("Invalid interval")
        return self


class PhoneticContext(RequestModel):
    slot: Literal["onset", "vowel", "coda"]
    left: Phone | None = None
    right: Phone | None = None
    left_boundary: Literal["same_syllable", "syllable", "word", "pause", "unknown"] = "unknown"
    right_boundary: Literal["same_syllable", "syllable", "word", "pause", "unknown"] = "unknown"
    onset: Phone | Literal["unknown"] | None = "unknown"
    syllable_position: Literal["initial", "noninitial", "unknown"] = "unknown"
    facts: list[
        Literal[
            "verb_inflection",
            "nasal_left_confirmed",
            "lateralization_no_exception",
            "single_coda_grammatical_liaison",
            "possessive_particle_ui",
            "non_particle_ui",
            "underlying_coda_d",
            "underlying_coda_t",
            "particle_or_suffix_i",
            "lexical_liaison_no_exception",
            "ending_eo_after_i_oe",
            "io_anio_ending",
            "stem_ending_not_passive_causative",
            "stem_cluster_lb_lt",
            "sino_korean_non_reduplicated",
            "adnominal_l_continuous",
            "ending_l_initial",
            "compound_saisiot_function",
        ]
    ] = Field(default_factory=list, max_length=20)
    reliable: bool = True


class PairInput(RequestModel):
    model_version: str = Field(min_length=1, max_length=80)
    practice_duration_ms: int = Field(ge=1000, le=300000)
    speech_mode: Literal["practice", "free"] = "practice"
    transcript: str | None = Field(default=None, max_length=2000)
    reference_source: Literal["provided", "confirmed_transcript", "asr_hypothesis", "none"] = (
        "provided"
    )
    reference_phones: list[Phone] | None = Field(default=None, min_length=1, max_length=512)
    reference_contexts: list[PhoneticContext] | None = Field(default=None, max_length=512)
    observations: list[Observation] = Field(max_length=512)

    @model_validator(mode="after")
    def intervals(self) -> Self:
        if self.speech_mode == "practice" and (
            self.transcript is not None or self.reference_source != "provided"
        ):
            raise ValueError("Practice uses session reference")
        if self.speech_mode == "free":
            if self.reference_source == "none":
                if self.reference_phones or self.transcript or not self.observations:
                    raise ValueError("Unreferenced speech requires observations only")
            elif not (self.transcript and self.transcript.strip()) and not self.reference_phones:
                raise ValueError("Reference transcript or phones required")
            if self.reference_source == "confirmed_transcript" and not (
                self.transcript and self.transcript.strip()
            ):
                raise ValueError("Confirmed transcript required")
        if self.reference_contexts is not None and (
            self.reference_phones is None
            or len(self.reference_contexts) != len(self.reference_phones)
        ):
            raise ValueError("One context per reference phone required")
        previous = 0
        for item in self.observations:
            if item.start_ms is not None:
                if item.start_ms < previous or item.end_ms > self.practice_duration_ms:
                    raise ValueError("Intervals must be ordered and within duration")
                previous = item.end_ms
        return self


class PairContext(RequestModel):
    word: str = Field(min_length=1, max_length=200)
    word_index: int = Field(ge=0, le=199)
    char_index: int = Field(ge=0, le=199)
    syllable_index: int = Field(ge=0, le=199)
    slot: Literal["onset", "vowel", "coda"]
    previous_word: str | None = Field(max_length=200)
    next_word: str | None = Field(max_length=200)


class PairConditionCheck(RequestModel):
    field: str = Field(min_length=1, max_length=100)
    label: str = Field(min_length=1, max_length=300)
    expected: str = Field(max_length=300)
    actual: str = Field(max_length=300)
    status: Literal["met", "missing", "not_met"]


class PairRuleMatch(RequestModel):
    condition_id: str = Field(min_length=1, max_length=120)
    rule_id: str = Field(min_length=1, max_length=80)
    evidence_id: str | None = Field(default=None, max_length=200)
    status: Literal["applicable", "conditions_missing", "context_mismatch", "source_unreviewed"]
    expected_phones: list[Phone] = Field(min_length=1, max_length=46)
    outcome: Literal["allowed", "different", "not_evaluated"]
    checks: list[PairConditionCheck] = Field(max_length=12)


class PairKnowledge(RequestModel):
    status: Literal[
        "applicable",
        "conditions_missing",
        "context_mismatch",
        "source_unreviewed",
        "no_evidence",
        "sequence_required",
    ]
    version: str = Field(max_length=80)
    rule_matches: list[PairRuleMatch] = Field(max_length=32)
    unimplemented_rule_ids: list[Annotated[str, Field(max_length=80)]] = Field(max_length=80)
    note: str = Field(max_length=300)


class PairResult(RequestModel):
    pair_id: str = Field(pattern=r"^p[1-9][0-9]{0,3}$")
    target: Phone | None
    observed: Phone | None
    target_index: int | None = Field(ge=0, le=511)
    observed_index: int | None = Field(ge=0, le=511)
    operation: Literal["match", "substitution", "insertion", "deletion"]
    previous_target: Phone | None
    next_target: Phone | None
    context: PairContext | None
    phonetic_context: PhoneticContext | None = None
    pair_key: str | None = Field(default=None, max_length=20)
    reason_code: str | None = Field(default=None, max_length=80)
    missing_conditions: list[str] = Field(default_factory=list, max_length=30)
    knowledge: PairKnowledge | None = None
    start_ms: int | None = Field(ge=0, le=300000)
    end_ms: int | None = Field(ge=0, le=300000)
    confidence: float | None = Field(ge=0, le=1, allow_inf_nan=False)
    uncertain: bool
    decision: Decision
    reason: str = Field(min_length=1, max_length=500)
    evidence_ids: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(max_length=64)


class PairEvidence(RequestModel):
    evidence_id: str = Field(min_length=1, max_length=200)
    rule_id: str = Field(min_length=1, max_length=80)
    cite_label: str = Field(min_length=1, max_length=200)
    url: str = Field(pattern=r"^https://korean\.go\.kr/kornorms/", max_length=500)
    quote: str = Field(min_length=1, max_length=1000)
    review_status: Literal["draft", "reviewed"]
    scope: Literal["exact_word_position", "phoneme_context"]
    source_id: str | None = Field(default=None, max_length=100)
    source_chunk_id: str | None = Field(default=None, max_length=100)
    source_text_sha256: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    text_kind: Literal["source_summary"] | None = None


class PairReport(RequestModel):
    schema_version: Literal["1", "2"]
    reference_source: Literal["provided", "confirmed_transcript", "asr_hypothesis", "none"] = (
        "provided"
    )
    text: str = Field(max_length=2000)
    reference_text: str = Field(max_length=2000)
    model_version: str = Field(min_length=1, max_length=80)
    pairs: list[PairResult] = Field(min_length=1, max_length=1024)
    evidence: list[PairEvidence] = Field(max_length=256)
    counts: dict[Decision, Annotated[int, Field(ge=0, le=1024)]]
    experimental: bool
    notice: str = Field(min_length=1, max_length=500)

    @model_validator(mode="after")
    def integrity(self) -> Self:
        ids = {e.evidence_id for e in self.evidence}
        if len(ids) != len(self.evidence):
            raise ValueError("Duplicate evidence")
        if not self.experimental and any(e.review_status != "reviewed" for e in self.evidence):
            raise ValueError("Unreviewed evidence requires experimental mode")
        target_index = observed_index = 0
        targets = [p.target for p in self.pairs if p.target is not None]
        expected_counts = dict.fromkeys(
            ("target_match", "context_allowed", "practice_candidate", "deferred"), 0
        )
        for index, pair in enumerate(self.pairs, 1):
            operation = (
                "insertion"
                if pair.target is None
                else "deletion"
                if pair.observed is None
                else "match"
                if pair.target == pair.observed
                else "substitution"
            )
            if (
                pair.pair_id != f"p{index}"
                or pair.operation != operation
                or (pair.target is None and pair.observed is None)
            ):
                raise ValueError("Invalid pair identity or operation")
            if pair.target_index != (
                target_index if pair.target is not None else None
            ) or pair.observed_index != (observed_index if pair.observed is not None else None):
                raise ValueError("Incomplete or reordered alignment")
            target_index += pair.target is not None
            observed_index += pair.observed is not None
            if not set(pair.evidence_ids) <= ids:
                raise ValueError("Dangling evidence reference")
            if pair.knowledge:
                for match in pair.knowledge.rule_matches:
                    if match.evidence_id is not None and match.evidence_id not in ids:
                        raise ValueError("Dangling retrieved evidence")
                    if match.status == "source_unreviewed" and (
                        match.evidence_id is not None or match.outcome != "not_evaluated"
                    ):
                        raise ValueError("Unreviewed retrieval must not judge")
                    if match.outcome != "not_evaluated" and (
                        match.status != "applicable"
                        or not match.evidence_id
                        or any(c.status != "met" for c in match.checks)
                    ):
                        raise ValueError("Conditional outcome without applicable evidence")
                    if match.outcome != "not_evaluated" and (
                        (match.outcome == "allowed") != (pair.observed in match.expected_phones)
                    ):
                        raise ValueError("Rule outcome disagrees with observed phone")
            if pair.decision in ("context_allowed", "practice_candidate") and (
                not pair.evidence_ids or (pair.context is None and pair.phonetic_context is None)
            ):
                raise ValueError("Contextual decision without evidence")
            if (
                pair.uncertain or pair.operation in ("insertion", "deletion")
            ) and pair.decision != "deferred":
                raise ValueError("Uncertain pair must be deferred")
            if pair.decision == "target_match" and pair.target != pair.observed:
                raise ValueError("Mismatched target_match")
            if self.schema_version == "2":
                if (
                    pair.pair_key != f"{pair.target or '∅'}>{pair.observed or '∅'}"
                    or not pair.reason_code
                ):
                    raise ValueError("Missing pair identity or reason")
                if (
                    self.reference_source in ("none", "asr_hypothesis")
                    and pair.decision != "deferred"
                ):
                    raise ValueError("Unconfirmed reference cannot be judged")
                if (
                    pair.phonetic_context
                    and not pair.phonetic_context.reliable
                    and pair.decision != "deferred"
                ):
                    raise ValueError("Unreliable reference context")
                if (
                    pair.confidence is not None
                    and pair.confidence < 0.6
                    and pair.decision != "deferred"
                ):
                    raise ValueError("Low confidence cannot be judged")
                if pair.phonetic_context:
                    t = pair.target_index
                    if (
                        t is None
                        or pair.phonetic_context.left != (targets[t - 1] if t else None)
                        or pair.phonetic_context.right
                        != (targets[t + 1] if t + 1 < len(targets) else None)
                    ):
                        raise ValueError("Context neighbours disagree with target sequence")
            if pair.context:
                context = pair.context
                start = context.char_index - context.syllable_index
                words = self.text.split()
                if (
                    start < 0
                    or context.syllable_index >= len(context.word)
                    or self.text[start : start + len(context.word)] != context.word
                    or context.word_index >= len(words)
                    or words[context.word_index] != context.word
                ):
                    raise ValueError("Invalid word-position context")
            expected_counts[pair.decision] += 1
        if self.counts != expected_counts:
            raise ValueError("Invalid totals")
        return self
