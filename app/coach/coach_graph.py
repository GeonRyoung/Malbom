"""WAS use-case draft. Inputs to providers are server-side, never request body claims."""

import re
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal, TypedDict
from unicodedata import normalize

from app.coach.relevance import unique_relevant
from app.coach.selector import MAX_EXCERPT, Selection, parse_choice

Assessment = Literal["TARGET_MATCH", "REVIEW_REQUIRED", "SYLLABLE_DIFFERENCE"]
CARDS = {
    "TARGET_MATCH": "목표와의 차이가 보고되지 않았습니다.",
    "REVIEW_REQUIRED": "음절별 판정을 보류합니다. 재녹음이 필요한지는 치료사에게 확인해 주세요.",
    "SYLLABLE_DIFFERENCE": (
        "치료사가 확인한 분석 결과에서 표시된 목표 음절에 차이가 보고되었습니다."
    ),
}
# Exact whole-utterance aliases only: no substring matching or user text in prompts.
INTENTS = {
    "어떤 차이인가요?": "summary",
    "이 음절을 설명해 주세요.": "summary",
    "다음에는 무엇을 하면 되나요?": "next_step",
    "어떻게 도울 수 있나요?": "next_step",
}
_REF = re.compile(r"[A-Za-z0-9_-]{1,128}")
_EVIDENCE_REF = re.compile(r"[A-Za-z0-9_.-]{1,128}")


def _ref(value):
    return isinstance(value, str) and _REF.fullmatch(value) is not None


class NotFound(Exception):
    """Map all scope denials to the same non-cacheable 404 with no details."""


@dataclass(frozen=True)
class Principal:
    account_id: str
    role: str  # derived from verified WAS session only


@dataclass(frozen=True)
class CoachRequest:
    result_id: str
    syllable_ref: str | None  # opaque WAS-issued ref; never derived from a user-supplied offset
    mode: Literal["detail", "chat"] = "detail"
    question: str | None = None
    conversation_id: str | None = None  # not issued/supported by this stateless MVP


@dataclass(frozen=True, order=True)
class Citation:
    evidence_id: str
    version: str
    sentence_id: str


@dataclass(frozen=True)
class Scope:
    result_id: str
    approval_revision: str
    syllable_ref: str | None
    utterance_id: str
    target_char_index: int | None
    target_syllable: str | None
    problem_code: str


@dataclass(frozen=True)
class Share:
    """Fresh authoritative projection; each true flag must be established by WAS."""

    guardian_id: str
    scope: Scope
    assessment: Assessment
    guardian_related: bool  # current relation to the child owning this result
    explicitly_shared: bool  # active share to this account for exactly this revision/ref
    therapist_approved: bool  # assigned therapist approved this projection for sharing
    allowed: frozenset[Citation] = frozenset()


@dataclass(frozen=True)
class Evidence:
    scope: Scope
    citation: Citation
    deployed: bool
    citable: bool
    excerpt: str  # immutable versioned sentence cleared for caregiver/local inference
    source: str = ""
    ref: str | None = None
    caregiver_intent: str | None = None  # private release metadata, bound to approval


@dataclass(frozen=True)
class CoachResponse:
    result_id: str
    syllable_ref: str | None
    target_char_index: int | None
    target_syllable: str | None
    code: Assessment
    card: str
    status: Literal["card_only", "approved_detail"]
    detail: str | None = None
    citations: tuple[Citation, ...] = ()
    sentence_ref: str | None = None


ResolveShare = Callable[[Principal, str, str | None], Share | None]
LookupEvidence = Callable[[Share], tuple[Evidence, ...]]
SelectExcerpt = Callable[[Selection], str]


class _State(TypedDict, total=False):
    principal: Principal
    request: CoachRequest
    share: Share
    intent: str | None
    relevant: Evidence | None
    selected: Evidence | None
    response: CoachResponse


class GuardianCoach:
    def __init__(
        self,
        resolve_share: ResolveShare,
        lookup: LookupEvidence,
        selector: SelectExcerpt | None = None,
    ):
        from langgraph.graph import END, START, StateGraph

        self._resolve = resolve_share
        self._lookup = lookup
        self._selector = selector
        graph = StateGraph(_State)
        graph.add_node("authorize", self._authorize)
        graph.add_node("gate_relevance", self._gate_relevance)
        graph.add_node("select_excerpt", self._select)
        graph.add_node("recheck_and_render", self._finish)
        graph.add_edge(START, "authorize")
        graph.add_conditional_edges(
            "authorize", self._route, {"retrieve": "gate_relevance", "finish": "recheck_and_render"}
        )
        graph.add_conditional_edges(
            "gate_relevance",
            lambda s: "select" if s["relevant"] is not None else "finish",
            {"select": "select_excerpt", "finish": "recheck_and_render"},
        )
        graph.add_edge("select_excerpt", "recheck_and_render")
        graph.add_edge("recheck_and_render", END)
        self._graph = graph.compile()  # no checkpoint/store or task history across requests

    def run(self, principal: Principal, request: CoachRequest) -> CoachResponse:
        from langsmith import tracing_context

        with tracing_context(enabled=False):
            return self._graph.invoke({"principal": principal, "request": request})["response"]

    def _current(self, principal, request):
        try:
            share = self._resolve(principal, request.result_id, request.syllable_ref)
            if not isinstance(share, Share):
                return None
            scope = share.scope
            if not (
                share.guardian_id == principal.account_id
                and isinstance(scope, Scope)
                and scope.result_id == request.result_id
                and scope.syllable_ref == request.syllable_ref
                and share.guardian_related is True
                and share.explicitly_shared is True
                and share.therapist_approved is True
                and share.assessment in CARDS
                and _ref(scope.approval_revision)
                and _ref(scope.utterance_id)
                and (
                    (
                        share.assessment != "SYLLABLE_DIFFERENCE"
                        and scope.syllable_ref is None
                        and scope.target_char_index is None
                        and scope.target_syllable is None
                        and not share.allowed
                    )
                    or (
                        share.assessment == "SYLLABLE_DIFFERENCE"
                        and _ref(scope.syllable_ref)
                        and type(scope.target_char_index) is int
                        and 0 <= scope.target_char_index < 1024
                        and isinstance(scope.target_syllable, str)
                        and len(scope.target_syllable) == 1
                        and "가" <= scope.target_syllable <= "힣"
                    )
                )
                and _ref(scope.problem_code)
                and isinstance(share.allowed, frozenset)
                and len(share.allowed) <= 256
                and all(
                    isinstance(c, Citation)
                    and all(
                        isinstance(v, str) and _EVIDENCE_REF.fullmatch(v)
                        for v in (c.evidence_id, c.version, c.sentence_id)
                    )
                    for c in share.allowed
                )
            ):
                return None
            return share
        except Exception:
            return None  # resolver outage also fails closed; instrument sanitized counters upstream

    def _authorize(self, state):
        principal, request = state["principal"], state["request"]
        if (
            principal.role != "guardian"
            or not _ref(principal.account_id)
            or not _ref(request.result_id)
            or (request.syllable_ref is not None and not _ref(request.syllable_ref))
            or request.conversation_id is not None
            or request.mode not in ("detail", "chat")
        ):
            raise NotFound()
        share = self._current(principal, request)
        if share is None:
            raise NotFound()
        intent = None
        if request.mode == "detail" and request.question is None:
            intent = "summary"
        elif (
            request.mode == "chat"
            and isinstance(request.question, str)
            and len(request.question) <= 120
        ):
            intent = INTENTS.get(normalize("NFC", request.question.strip()))
        return {"share": share, "intent": intent}

    def _route(self, state):
        share = state["share"]
        if (
            share.assessment == "SYLLABLE_DIFFERENCE"
            and state["intent"]
            and share.allowed
            and self._selector is not None
        ):
            return "retrieve"
        return "finish"

    def _approved(self, share):
        try:
            rows = self._lookup(share)
            if not isinstance(rows, tuple) or len(rows) > 128:
                return ()
            by_citation = {}
            for row in rows:
                if not isinstance(row, Evidence) or row.citation not in share.allowed:
                    continue
                # Ambiguous/mixed representations of the same approved sentence fail closed.
                if row.citation in by_citation:
                    return ()
                by_citation[row.citation] = row
            return tuple(
                row
                for _, row in sorted(by_citation.items())
                if row.scope == share.scope
                and row.deployed is True
                and row.citable is True
                and isinstance(row.excerpt, str)
                and 0 < len(row.excerpt) <= MAX_EXCERPT
                and row.excerpt.strip()
                and row.excerpt.isprintable()
            )  # inspect the full bounded set; truncation could hide a second match
        except Exception:
            return ()

    def _gate_relevance(self, state):
        return {"relevant": unique_relevant(state["intent"], self._approved(state["share"]))}

    def _select(self, state):
        relevant = state["relevant"]
        prompt = Selection(
            state["intent"], state["share"].scope.target_syllable, (relevant.excerpt,)
        )
        try:
            choice = parse_choice(self._selector(prompt), 1)
        except Exception:
            choice = None
        # Qwen can veto, but cannot establish relevance or pick an alternative.
        return {"selected": relevant if choice == "c1" else None}

    def _finish(self, state):
        share, selected = state["share"], state.get("selected")
        # Re-read live release/citation status, then check audience and revision before output.
        if selected is not None and selected != unique_relevant(
            state["intent"], self._approved(share)
        ):
            selected = None
        if self._current(state["principal"], state["request"]) != share:
            raise NotFound()
        scope = share.scope
        return {
            "response": CoachResponse(
                scope.result_id,
                scope.syllable_ref,
                scope.target_char_index,
                scope.target_syllable,
                share.assessment,
                CARDS[share.assessment],
                "approved_detail" if selected else "card_only",
                selected.excerpt if selected else None,
                (selected.citation,) if selected else (),
                selected.ref if selected else None,
            )
        }
