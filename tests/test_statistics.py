from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from jsonschema import Draft202012Validator
from sqlalchemy.orm import Session

from app.db.attempt import PracticeAttempt
from app.db.auth import User
from app.db.engine import get_engine
from app.db.practice import PracticeSession
from app.db.seed import seed_development
from tests import test_password_change, test_policy_consents, test_practice
from tests.test_contract import SPEC

account = test_password_change.account
signup_env = test_password_change.signup_env
logged = test_password_change.logged
PATH = "/api/v1/users/me/practice-statistics"


def query(client, start="2026-11-01", end="2026-11-03"):
    return client.get(PATH, params={"from": start, "to": end})


def counts(started=0, completed=0, attempts=0, distinct=0, duration=0):
    return dict(
        sessionsStarted=started,
        sessionsCompleted=completed,
        attemptsRecorded=attempts,
        distinctContentsPracticed=distinct,
        totalPracticeDurationMs=duration,
    )


def test_empty_days_and_leap_year(logged, client):
    result = query(client, "2024-01-01", "2024-12-31")
    assert result.status_code == 200, result.text
    body = result.json()
    schema = SPEC["paths"][PATH]["get"]["responses"]["200"]["content"]["application/json"]["schema"]
    Draft202012Validator({**schema, "components": SPEC["components"]}).validate(body)
    assert body["timezone"] == "Asia/Seoul" and len(body["daily"]) == 366
    assert body["totals"] == counts()
    assert body["daily"][59] == {"date": "2024-02-29", **counts()}
    assert body["daily"][0]["date"] == "2024-01-01"
    assert body["daily"][-1]["date"] == "2024-12-31"


@pytest.mark.parametrize(
    "params,code",
    [
        ({}, "VALIDATION_ERROR"),
        ({"from": "2026-11-01"}, "VALIDATION_ERROR"),
        ({"from": "2026-11-03", "to": "2026-11-01"}, "DATE_RANGE_INVALID"),
        ({"from": "2024-01-01", "to": "2025-01-01"}, "DATE_RANGE_INVALID"),
        ({"from": "2025-02-29", "to": "2025-03-01"}, "VALIDATION_ERROR"),
        ({"from": "20261101", "to": "2026-11-01"}, "VALIDATION_ERROR"),
        ({"from": "2026-11-01T00:00:00Z", "to": "2026-11-01"}, "VALIDATION_ERROR"),
        ({"from": "2026-11-01", "to": "2026-11-01", "userId": "other"}, "VALIDATION_ERROR"),
    ],
)
def test_bad_ranges(logged, client, params, code):
    result = client.get(PATH, params=params)
    assert result.status_code == 422 and result.json()["code"] == code


def test_query_duplicates_and_auth(logged, client):
    assert client.get(PATH + "?from=2026-11-01&from=2026-11-01&to=2026-11-01").status_code == 422
    assert client.request("GET", PATH, content=b"{}").status_code == 400
    client.cookies.clear()
    assert query(client).status_code == 401


def add_session(db, user_id, content_id, started, status, finished=None):
    row = PracticeSession(
        user_id=user_id,
        content_id=content_id,
        content={},
        status=status,
        created_at=started,
        expires_at=started + timedelta(days=1),
        finished_at=finished,
    )
    db.add(row)
    db.flush()
    return row


def add_attempt(db, row, at, ordinal, failed=False):
    db.add(
        PracticeAttempt(
            session_id=row.id,
            ordinal=ordinal,
            recorded_at=at,
            practice_duration_ms=1000,
            analysis_status="failed" if failed else "succeeded",
            analysis_summary=None if failed else {"feedbackCards": [], "soundGraph": None},
        )
    )


def test_kst_boundaries_event_times_and_period_distinct(logged, client):
    # UTC Oct 31 15:00 = KST Nov 1 00:00. Right boundary is exclusive.
    lower = datetime(2026, 10, 31, 15, tzinfo=UTC)
    with Session(get_engine()) as db, db.begin():
        content = str(uuid4())
        first = add_session(db, logged, content, lower - timedelta(seconds=1), "completed", lower)
        add_attempt(db, first, lower - timedelta(microseconds=1), 1)
        add_attempt(db, first, lower, 2, failed=True)
        second = add_session(db, logged, content, lower, "abandoned", lower + timedelta(hours=1))
        add_attempt(db, second, lower + timedelta(days=1), 1)
        third = add_session(db, logged, str(uuid4()), lower + timedelta(days=1), "expired")
        add_attempt(db, third, lower + timedelta(days=3) - timedelta(microseconds=1), 1)
        add_attempt(db, third, lower + timedelta(days=3), 2)
        other = User(
            email="other-statistics@example.com",
            password_hash=db.get(User, logged).password_hash,
            display_name="Other user",
            email_verified=True,
        )
        db.add(other)
        db.flush()
        foreign = add_session(db, other.id, str(uuid4()), lower, "completed", lower)
        add_attempt(db, foreign, lower, 1)
        add_session(
            db, logged, content, lower + timedelta(days=3), "completed", lower + timedelta(days=3)
        )
    result = query(client)
    assert result.status_code == 200, result.text
    data = result.json()
    assert data["totals"] == counts(2, 1, 3, 2, 3000)
    assert data["daily"] == [
        {"date": "2026-11-01", **counts(1, 1, 1, 1, 1000)},
        {"date": "2026-11-02", **counts(1, 0, 1, 1, 1000)},
        {"date": "2026-11-03", **counts(0, 0, 1, 1, 1000)},
    ]
    assert sum(day["distinctContentsPracticed"] for day in data["daily"]) == 3
    single = query(client, "2026-11-02", "2026-11-02").json()
    assert single["totals"] == counts(1, 0, 1, 1, 1000)
    assert len(single["daily"]) == 1


def test_actual_attempt_replay_does_not_double_count(logged, client):
    seed_development(get_engine())
    headers = test_policy_consents.headers(client)
    created = test_practice.create(client, headers)
    assert created.status_code == 201
    path = created.headers["location"] + "/attempts"
    body = {"practiceDurationMs": 1500, "analysisStatus": "failed", "analysisSummary": None}
    headers["Idempotency-Key"] = str(uuid4())
    first = client.post(path, json=body, headers=headers)
    assert first.status_code == 201
    from app.api.v1.statistics import SEOUL

    today = datetime.now(SEOUL).date().isoformat()
    before = query(client, today, today).json()
    assert before["totals"] == counts(1, 0, 1, 1, 1500)
    assert client.post(path, json=body, headers=headers).status_code == 201
    assert query(client, today, today).json() == before
