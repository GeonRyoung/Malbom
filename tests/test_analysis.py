from uuid import uuid4

import pytest
from sqlalchemy import select

from app import analysis_worker as worker
from app.core.auth import transaction
from app.db.analysis import AnalysisJob
from app.db.attempt import PracticeAttempt
from tests import test_practice

auth_env = test_practice.auth_env
password_hash = test_practice.password_hash
practice_env = test_practice.practice_env
BODY = {
    "modelVersion": "olkavs-g2pk2-epoch7-v1",
    "practiceDurationMs": 1400,
    "utteranceDurationMs": 700,
    "observations": [],
}


@pytest.mark.parametrize("outcome", ["succeeded", "failed", "canceled"])
def test_job_lifecycle(outcome, client, practice_env):
    session = test_practice.create(client, practice_env)
    base = session.headers["location"] + "/analysis-jobs"
    headers = {**practice_env, "Idempotency-Key": str(uuid4())}
    assert client.post(base, json={**BODY, "video": "data:"}, headers=headers).status_code == 422
    accepted = client.post(base, json=BODY, headers=headers)
    assert accepted.status_code == 202
    url = accepted.headers["location"]
    assert client.post(base, json=BODY, headers=headers).json() == accepted.json()
    assert (
        client.post(base, json={**BODY, "practiceDurationMs": 1500}, headers=headers).status_code
        == 409
    )
    work = worker.claim()
    assert client.get(url).json()["status"] == "processing"
    if outcome == "canceled":
        assert client.post(url + "/cancel", headers=practice_env).json()["status"] == "canceled"
        assert client.post(url + "/cancel", headers=practice_env).status_code == 200
    result = {"summary": "음소 비교 완료"} if outcome == "succeeded" else None
    worker.finish(work, result)
    worker.finish(work, result)
    value = client.get(url).json()
    assert value["status"] == outcome
    with transaction() as db:
        assert db.get(AnalysisJob, value["jobId"]).payload is None
        attempts = db.scalars(select(PracticeAttempt)).all()
        assert len(attempts) == int(outcome != "canceled")
        if attempts:
            assert attempts[0].id == value["attemptId"]
            assert attempts[0].analysis_status == outcome
    if outcome != "canceled":
        assert client.post(url + "/cancel", headers=practice_env).status_code == 409
