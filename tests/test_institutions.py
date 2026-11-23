from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core import auth
from app.core.institution import invitation_token
from app.db.auth import User
from app.db.institution import Invitation
from app.main import create_app
from scripts.provision_institution import grant
from tests.test_auth import EMAIL, ORIGIN, PASSWORD, auth_env, password_hash  # noqa: F401


def login(client, email):
    csrf = client.get("/api/v1/auth/csrf").json()["csrfToken"]
    headers = {"Origin": ORIGIN, "X-CSRF-Token": csrf}
    result = client.post(
        "/api/v1/auth/login", json={"email": email, "password": PASSWORD}, headers=headers
    )
    assert result.status_code == 200, result.text
    return {"Origin": ORIGIN, "X-CSRF-Token": result.json()["csrfToken"]}


def add_member(db, email, hashed):
    db.add(
        User(
            email=email,
            email_verified=True,
            display_name="테스트",
            password_hash=hashed,
            terms_version="test-terms-1",
            privacy_version="test-privacy-1",
        )
    )


def test_family_invitation_is_bound_to_email_and_consent_is_versioned(auth_env, client):  # noqa: F811
    guardian_email = "family@example.com"
    with auth.transaction() as db:
        org = grant(db, "연습기관", "test-code", EMAIL, False)
        add_member(db, guardian_email, db.get(User, auth_env).password_hash)
    headers = login(client, EMAIL)
    join = {"institutionCode": "test-code", "requestedRole": "therapist"}
    assert (
        client.post("/api/v1/institution-memberships", json=join, headers=headers).status_code
        == 201
    )
    res = client.post(
        f"/api/v1/institutions/{org}/invitations",
        headers=headers,
        json={"alias": "가상 아이", "learnerType": "child", "guardianEmail": guardian_email},
    )
    assert res.status_code == 201, res.text
    learner = res.json()["learnerId"]
    with auth.transaction() as db:
        token = invitation_token(db.scalar(select(Invitation)))
    path = "/api/v1/family-invitations/accept"
    assert client.post(path, json={"token": token}, headers=headers).status_code == 404
    with TestClient(create_app()) as parent:
        ph = login(parent, guardian_email)
        assert (
            parent.post("/api/v1/institution-memberships", json=join, headers=ph).status_code == 404
        )
        assert parent.post(path, json={"token": token}, headers=ph).status_code == 201
        assert parent.post(path, json={"token": token}, headers=ph).status_code == 409
        cpath = f"/api/v1/learners/{learner}/consents"
        data = {
            "policyVersion": "family-v1",
            "choices": [
                {"kind": k, "accepted": True}
                for k in ["practiceStorage", "phoneObservationTransfer", "localMediaProcessing"]
            ],
        }
        assert parent.put(cpath, json=data).status_code == 403
        assert parent.put(cpath, json=data, headers=ph).json()["revision"] == 1
        assert parent.put(cpath, json=data, headers=ph).json()["revision"] == 1
        data["choices"][0]["accepted"] = False
        assert parent.put(cpath, json=data, headers=ph).json()["revision"] == 2
        assert client.get(cpath).status_code == 404
