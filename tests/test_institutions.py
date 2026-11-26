from fastapi.testclient import TestClient
from sqlalchemy import select

from app import mail_worker
from app.core import auth
from app.core.config import get_settings
from app.core.institution import invitation_token
from app.db.auth import User
from app.db.device import DeviceBinding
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


def test_family_invitation_mail_links_to_web_join_page(auth_env, client, monkeypatch):  # noqa: F811
    with auth.transaction() as db:
        org = grant(db, "연습기관", "test-code", EMAIL, False)
    headers = login(client, EMAIL)
    join = {"institutionCode": "test-code", "requestedRole": "therapist"}
    assert (
        client.post("/api/v1/institution-memberships", json=join, headers=headers).status_code
        == 201
    )
    res = client.post(
        f"/api/v1/institutions/{org}/invitations",
        headers=headers,
        json={"alias": "가상 아이", "learnerType": "child", "guardianEmail": "family@example.com"},
    )
    assert res.status_code == 201, res.text
    with auth.transaction() as db:
        token = invitation_token(db.scalar(select(Invitation)))
    for key, value in {
        "MAIL_WEB_ORIGIN": ORIGIN,
        "SMTP_HOST": "localhost",
        "SMTP_SECURITY": "plain",
        "SMTP_FROM": "no-reply@example.com",
    }.items():
        monkeypatch.setenv(key, value)
    get_settings.cache_clear()
    sent = []
    monkeypatch.setattr(mail_worker, "deliver_message", lambda message, _: sent.append(message))
    assert mail_worker.deliver_family_invitation()
    assert len(sent) == 1
    # 메일 링크는 API 경로가 아니라 웹의 초대 화면(/family/join)으로 가야 합니다.
    assert f"{ORIGIN}/family/join#token={token}" in sent[0].get_content()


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
        with TestClient(create_app()) as device:
            anon = device.get("/api/v1/auth/csrf").json()["csrfToken"]
            dh = {"Origin": ORIGIN, "X-CSRF-Token": anon}
            pairing = device.post(
                "/api/v1/device-pairings", headers=dh, json={"deviceName": "테스트 태블릿"}
            )
            assert pairing.status_code == 201, pairing.text
            payload = pairing.json()
            assert len(payload["code"]) == 6
            approval = {"code": payload["code"], "learnerId": learner}
            assert (
                parent.post(
                    "/api/v1/device-pairings/approve", json=approval, headers=ph
                ).status_code
                == 200
            )
            assert (
                parent.post(
                    "/api/v1/device-pairings/approve", json=approval, headers=ph
                ).status_code
                == 404
            )
            res = device.post(
                f"/api/v1/device-pairings/{payload['pairingId']}/exchange", headers=dh
            )
            assert res.status_code == 200, res.text
            assert device.get("/api/v1/users/me").status_code == 403
            assert device.get(f"/api/v1/learners/{learner}/today").status_code == 200
            # A pre-migration tablet can upgrade once while its short session is alive.
            with auth.transaction() as db:
                binding = db.get(DeviceBinding, learner)
                binding.resume_hash = binding.resume_until = None
            device.cookies.delete("malbom_device")
            endpoint = "/api/v1/device-sessions/resume"
            dh["X-CSRF-Token"] = res.json()["csrfToken"]
            assert device.post(endpoint, headers=dh).status_code == 200
            saved = device.cookies.get("malbom_device")
            with TestClient(create_app()) as restarted:
                token = restarted.get("/api/v1/auth/csrf").json()["csrfToken"]
                headers = {"Origin": ORIGIN, "X-CSRF-Token": token}
                assert restarted.post(endpoint, headers=headers).status_code == 404
                restarted.cookies.set("malbom_device", saved, path="/api/v1/device-sessions")
                assert restarted.post(endpoint, headers=headers).json()["learnerId"] == learner
                data["choices"][0]["accepted"] = False
                assert parent.put(cpath, json=data, headers=ph).json()["revision"] == 2
                assert restarted.get(f"/api/v1/learners/{learner}/today").status_code == 401
                headers["X-CSRF-Token"] = restarted.get("/api/v1/auth/csrf").json()["csrfToken"]
                assert restarted.post(endpoint, headers=headers).status_code == 404
            assert device.get(f"/api/v1/learners/{learner}/today").status_code == 401
        assert client.get(cpath).status_code == 404
