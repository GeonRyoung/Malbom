import copy
import json
import socket
import subprocess
import sys
import time
from contextlib import ExitStack
from pathlib import Path
from uuid import uuid4

import pytest
from pydantic import ValidationError
from sqlalchemy import select

from app.api.v1 import phoneme_reviews
from app.core.auth import transaction
from app.core.config import get_settings
from app.core.phoneme_pairs import PairInput, PairReport
from app.db.content import Content
from app.db.seed import CONTENT_ID
from tests import test_practice

auth_env = test_practice.auth_env
password_hash = test_practice.password_hash
practice_env = test_practice.practice_env
create = test_practice.create

ROOT = Path(__file__).resolve().parents[2]
TOKEN = "contextual-pairs-test-token-at-least-32-chars"
BODY = dict(
    modelVersion="synthetic-pairs-v1",
    practiceDurationMs=2500,
    observations=[
        dict(token=p, startMs=i * 220, endMs=i * 220 + 180, confidence=0.9)
        for i, p in enumerate("k0 uu ng mm uu ll c0 ii h0 ee".split())
    ],
)


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def stop(proc):
    proc.terminate()
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=5)


@pytest.fixture
def services(monkeypatch):
    ai_port, rag_port = free_port(), free_port()
    monkeypatch.setenv("MALBOM_ANALYSIS_TOKEN", TOKEN)
    monkeypatch.setenv("MALBOM_ANALYSIS_AI_URL", f"http://127.0.0.1:{ai_port}")
    get_settings.cache_clear()
    with ExitStack() as stack:
        for repo, port, flags in [
            ("MalBom-rag", rag_port, ["--experimental-drafts"]),
            ("MalBom-ai", ai_port, ["--rag", f"http://127.0.0.1:{rag_port}"]),
        ]:
            proc = subprocess.Popen(
                [sys.executable, "-m", "scripts.contextual_service", "--port", str(port), *flags],
                cwd=ROOT / repo,
            )
            stack.callback(stop, proc)
            deadline = time.monotonic() + 10
            while True:
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                        break
                except OSError:
                    if proc.poll() is not None or time.monotonic() > deadline:
                        pytest.fail(f"{repo} failed to start")
                    time.sleep(0.05)
        yield


def test_http_pairs_persist_replay_and_authorization(client, practice_env, services):
    with transaction() as db:
        content = db.scalar(select(Content).where(Content.id == CONTENT_ID))
        content.practice_text = "국물 지혜"
    started = create(client, practice_env).json()
    path = f"/api/v1/practice-sessions/{started['id']}/phoneme-reviews"
    headers = {**practice_env, "Idempotency-Key": str(uuid4())}
    response = client.post(path, json=BODY, headers=headers)
    assert response.status_code == 201, response.text
    result = response.json()
    assert len(result["report"]["pairs"]) == 10
    assert result["report"]["pairs"][2]["decision"] == "context_allowed"
    assert result["report"]["pairs"][-1]["decision"] == "context_allowed"
    assert result["report"]["pairs"][2]["evidenceIds"]
    assert result["attempt"]["ordinal"] == 1
    fetched = client.get(response.headers["Location"])
    assert fetched.json() == result
    replay = client.post(path, json=BODY, headers=headers)
    assert replay.headers["Idempotency-Replayed"] == "true"
    assert replay.json() == result
    assert client.get(f"/api/v1/practice-sessions/{started['id']}").json()["attemptCount"] == 1
    assert (
        client.post(path, json=BODY, headers={"Idempotency-Key": str(uuid4())}).status_code == 403
    )
    client.cookies.clear()
    assert client.get(response.headers["Location"]).status_code == 401


def test_service_failure_does_not_store_attempt(client, practice_env, monkeypatch):
    session = create(client, practice_env).json()
    path = f"/api/v1/practice-sessions/{session['id']}/phoneme-reviews"
    response = client.post(
        path, json=BODY, headers={**practice_env, "Idempotency-Key": str(uuid4())}
    )
    assert response.status_code == 503
    assert client.get(f"/api/v1/practice-sessions/{session['id']}").json()["attemptCount"] == 0


def test_invalid_observations():
    for change in [
        {"token": "<blank>"},
        {"token": "nn", "confidence": float("nan")},
        {"token": "nn", "startMs": 100, "endMs": 50},
    ]:
        with pytest.raises(ValidationError):
            PairInput.model_validate({**BODY, "observations": [change]})


def test_result_validation(configured_env, services):
    wire = PairInput.model_validate(BODY).model_dump(by_alias=True)
    report = phoneme_reviews.analyze({**wire, "text": "국물 지혜", "referenceText": "국물 지혜"})
    for mutate in ("missing", "dangling", "counts", "uncertain"):
        bad = copy.deepcopy(report.model_dump(by_alias=True))
        if mutate == "missing":
            bad["pairs"].pop(0)
        elif mutate == "dangling":
            bad["evidence"] = []
        elif mutate == "counts":
            bad["counts"]["deferred"] = 100
        else:
            bad["pairs"][2]["uncertain"] = True
        with pytest.raises(ValidationError):
            PairReport.model_validate(bad)


def test_free_speech_ignores_session_word_and_persists(client, practice_env, services):
    session = create(client, practice_env).json()
    path = f"/api/v1/practice-sessions/{session['id']}/phoneme-reviews"
    payload = {
        **BODY,
        "speechMode": "free",
        "referenceSource": "confirmed_transcript",
        "transcript": "각모 느페",
        "observations": [
            {"token": p, "confidence": 0.9} for p in "k0 aa ng mm oo nn xx ph ee".split()
        ],
    }
    response = client.post(
        path, json=payload, headers={**practice_env, "Idempotency-Key": str(uuid4())}
    )
    assert response.status_code == 201, response.text
    report = response.json()["report"]
    assert report["text"] == "각모 느페"
    assert report["schemaVersion"] == "2"
    assert report["pairs"][2]["decision"] == "context_allowed"
    assert all(e["scope"] == "phoneme_context" for e in report["evidence"])
    assert client.get(response.headers["Location"]).json() == response.json()


@pytest.mark.parametrize("source", ["none", "asr_hypothesis"])
def test_unconfirmed_speech_never_claims_correctness(client, practice_env, services, source):
    session = create(client, practice_env).json()
    payload = {**BODY, "speechMode": "free", "referenceSource": source}
    if source == "asr_hypothesis":
        payload["transcript"] = "국물 지혜"
    response = client.post(
        f"/api/v1/practice-sessions/{session['id']}/phoneme-reviews",
        json=payload,
        headers={**practice_env, "Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 201, response.text
    assert all(p["decision"] == "deferred" for p in response.json()["report"]["pairs"])


def test_large_context_arrays_have_bounded_dedicated_limit(client, practice_env):
    session = create(client, practice_env).json()
    payload = {
        **BODY,
        "speechMode": "free",
        "referenceSource": "provided",
        "referencePhones": ["aa"] * 512,
        "referenceContexts": [
            {
                "slot": "vowel",
                "leftBoundary": "unknown",
                "rightBoundary": "unknown",
                "onset": "unknown",
                "syllablePosition": "unknown",
                "facts": [],
                "reliable": True,
            }
        ]
        * 512,
    }
    assert len(json.dumps(payload)) > 65536
    path = f"/api/v1/practice-sessions/{session['id']}/phoneme-reviews"
    response = client.post(
        path, json=payload, headers={**practice_env, "Idempotency-Key": str(uuid4())}
    )
    assert response.status_code == 503  # reaches the unconfigured service, not 413
    assert client.post(path, content=b" " * 1048577, headers=practice_env).status_code == 413


@pytest.mark.parametrize(
    "target,observed,left,right,facts,expected",
    [
        ("tf", "ch", None, "ii", ["underlying_coda_t", "particle_or_suffix_i"], "context_allowed"),
        ("k0", "kk", "nf", "aa", ["stem_ending_not_passive_causative"], "context_allowed"),
        ("k0", "kk", "nf", "aa", [], "deferred"),
        ("aa", "uu", None, None, [], "deferred"),
    ],
)
def test_context_knowledge_survives_http_and_storage(
    client, practice_env, services, target, observed, left, right, facts, expected
):
    session = create(client, practice_env).json()
    reference = ([left] if left else []) + [target] + ([right] if right else [])
    observations = ([left] if left else []) + [observed] + ([right] if right else [])
    position = 1 if left else 0
    contexts = [
        {
            "slot": "coda" if p in ("tf", "nf") else "onset" if p == "k0" else "vowel",
            "leftBoundary": "syllable",
            "rightBoundary": "syllable",
            "facts": facts if i == position else [],
            "reliable": True,
        }
        for i, p in enumerate(reference)
    ]
    response = client.post(
        f"/api/v1/practice-sessions/{session['id']}/phoneme-reviews",
        json={
            **BODY,
            "speechMode": "free",
            "referenceSource": "provided",
            "referencePhones": reference,
            "referenceContexts": contexts,
            "observations": [{"token": p, "confidence": 0.9} for p in observations],
        },
        headers={**practice_env, "Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 201, response.text
    report = response.json()["report"]
    pair = report["pairs"][position]
    assert pair["decision"] == expected
    assert pair["knowledge"]["status"] == (
        "no_evidence" if target == "aa" else "applicable" if facts else "conditions_missing"
    )
    if facts:
        assert any(
            m["status"] == "applicable" and m["outcome"] == "allowed"
            for m in pair["knowledge"]["ruleMatches"]
        )
        assert all(
            e["sourceTextSha256"] and e["textKind"] == "source_summary" for e in report["evidence"]
        )
    assert client.get(response.headers["Location"]).json() == response.json()


def test_large_evidence_response_uses_bounded_expanded_limit(client, practice_env, services):
    session = create(client, practice_env).json()
    response = client.post(
        f"/api/v1/practice-sessions/{session['id']}/phoneme-reviews",
        json={
            **BODY,
            "speechMode": "free",
            "referenceSource": "provided",
            "referencePhones": ["k0"] * 512,
            "observations": [{"token": "kk", "confidence": 0.9}] * 512,
        },
        headers={**practice_env, "Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 201, response.text
    assert len(response.json()["report"]["pairs"]) == 512
    assert 1048576 < len(response.content) < 8 * 1024 * 1024
    assert client.get(response.headers["Location"]).json() == response.json()
