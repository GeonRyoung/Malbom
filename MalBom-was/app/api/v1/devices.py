import base64
import hmac
import re
import secrets
from datetime import timedelta

from fastapi import APIRouter, Request, Response
from pydantic import Field
from sqlalchemy import delete, select

from app.api.v1.institutions import DB, MemberRoute
from app.core import auth
from app.core.errors import ProblemError
from app.core.institution import conflict, consent_valid, learner_access, secret_digest
from app.core.practice import not_found
from app.core.requests import RequestModel, ResourceId
from app.db.auth import AuthSession, User
from app.db.device import DeviceBinding, DevicePairing
from app.db.institution import Learner, identifier

router = APIRouter(route_class=MemberRoute)
ANON = {"x-audience": "anonymous"}


class DeviceName(RequestModel):
    device_name: str = Field(min_length=1, max_length=80)


class Approval(RequestModel):
    code: str = Field(pattern=r"^[0-9]{6}$")
    learner_id: ResourceId


def anonymous_key(request):
    if request.state.auth_user_id or not request.state.auth_raw:
        raise ProblemError(403, "PAIRING_SESSION_REQUIRED", "미연결 기기의 세션을 사용하세요.")
    return auth.token_hash(request.state.auth_raw)


def active_pair(row):
    if row is None:
        raise not_found()
    if auth.utc(row.expires_at) <= auth.now():
        raise ProblemError(410, "PAIRING_EXPIRED", "연결 코드가 만료되었습니다.")
    return row


@router.post(
    "/device-pairings", operation_id="issueDevicePairing", status_code=201, openapi_extra=ANON
)
def issue_pairing(body: DeviceName, request: Request, db: DB):
    issuer = anonymous_key(request)
    auth.rate_limit("pairing-ip", request.client.host, 10)
    db.execute(
        delete(DevicePairing).where(
            (DevicePairing.expires_at <= auth.now()) | (DevicePairing.issuer == issuer)
        )
    )
    for _ in range(8):
        code = f"{secrets.randbelow(1000000):06d}"
        digest = secret_digest("pair-code", code)
        if not db.scalar(select(DevicePairing.id).where(DevicePairing.code_hash == digest)):
            break
    else:
        raise conflict("PAIRING_BUSY", "잠시 뒤 다시 시도하세요.")
    row = DevicePairing(
        issuer=issuer,
        code_hash=digest,
        label=body.device_name,
        status="pending",
        expires_at=auth.now() + timedelta(minutes=10),
    )
    db.add(row)
    db.flush()
    return {"pairingId": row.id, "code": code, "expiresAt": auth.timestamp(row.expires_at)}


@router.get("/device-pairings/{pairing}", operation_id="getDevicePairing", openapi_extra=ANON)
def get_pairing(pairing: ResourceId, request: Request, db: DB):
    issuer = anonymous_key(request)
    row = db.scalar(
        select(DevicePairing).where(DevicePairing.id == pairing, DevicePairing.issuer == issuer)
    )
    if not row:
        raise not_found()
    return {"status": "expired" if auth.utc(row.expires_at) <= auth.now() else row.status}


@router.post("/device-pairings/approve", operation_id="approveDevicePairing")
def approve(body: Approval, request: Request, db: DB):
    learner = learner_access(
        db, body.learner_id, request.state.auth_user_id, {"guardian"}, lock=True
    )
    if not consent_valid(db, learner) or learner.status != "active":
        raise ProblemError(403, "CONSENT_REQUIRED", "유효한 보호자 동의가 필요합니다.")
    row = active_pair(
        db.scalar(
            select(DevicePairing)
            .where(DevicePairing.code_hash == secret_digest("pair-code", body.code))
            .with_for_update()
        )
    )
    row.code_hash = None
    row.learner_id = learner.id
    row.status = "approved"
    return {"pairingId": row.id, "status": row.status}


def revoke_device(db, learner_id):
    binding = db.get(DeviceBinding, learner_id)
    if binding:
        db.execute(delete(AuthSession).where(AuthSession.token_hash == binding.session_hash))
        db.delete(binding)
        db.flush()


@router.post(
    "/device-pairings/{pairing}/exchange", operation_id="exchangeDevicePairing", openapi_extra=ANON
)
def exchange(pairing: ResourceId, request: Request, response: Response, db: DB):
    issuer = anonymous_key(request)
    row = active_pair(
        db.scalar(
            select(DevicePairing)
            .where(DevicePairing.id == pairing, DevicePairing.issuer == issuer)
            .with_for_update()
        )
    )
    if row.status != "approved":
        raise conflict("PAIRING_NOT_APPROVED", "보호자의 연결 승인을 확인하세요.")
    learner = db.scalar(select(Learner).where(Learner.id == row.learner_id).with_for_update())
    if learner.status != "active" or not consent_valid(db, learner):
        raise ProblemError(403, "CONSENT_REQUIRED", "유효한 보호자 동의가 필요합니다.")
    if not learner.practice_user_id:
        uid = identifier()
        db.add(
            User(
                id=uid,
                email=f"device-{uid}@malbom.invalid",
                password_hash="!",
                email_verified=True,
                display_name="연습 기기",
                terms_version=auth.auth_settings().current_terms_version,
                privacy_version=auth.auth_settings().current_privacy_version,
            )
        )
        db.flush()
        learner.practice_user_id = uid
    revoke_device(db, learner.id)
    binding = DeviceBinding(learner_id=learner.id, name=row.label, linked_at=auth.now())
    db.add(binding)
    row.status = "exchanged"
    return start_device_session(db, learner, binding, request, response, secrets.token_urlsafe(32))


DEVICE_COOKIE = "malbom_device"
DEVICE_PATH = "/api/v1/device-sessions"
DEVICE_LIFETIME = timedelta(days=365)


def access_token(secret, issued_at):
    # Concurrent resumes after a restart return the same still-live short session.
    message = ("device-access-v1:" + auth.timestamp(issued_at)).encode()
    return (
        base64.urlsafe_b64encode(hmac.digest(secret.encode(), message, "sha256"))
        .decode()
        .rstrip("=")
    )


def start_device_session(db, learner, binding, request, response, secret):
    now = auth.now()
    previous = db.get(AuthSession, binding.session_hash) if binding.session_hash else None
    raw = access_token(secret, previous.created_at if previous else now)
    if not (
        previous
        and min(auth.utc(previous.expires_at), auth.utc(previous.absolute_expires_at)) > now
        and hmac.compare_digest(previous.token_hash, auth.token_hash(raw))
    ):
        if previous:
            db.delete(previous)
            db.flush()
        raw = access_token(secret, now)
        session = auth.store_session(db, raw, learner.practice_user_id, now)
        binding.session_hash = session.token_hash
    binding.resume_hash = auth.token_hash(secret)
    binding.resume_until = now + DEVICE_LIFETIME
    binding.last_seen_at = now
    if not request.state.auth_user_id:
        db.execute(
            delete(AuthSession).where(
                AuthSession.token_hash == auth.token_hash(request.state.auth_raw),
                AuthSession.user_id.is_(None),
            )
        )
    response.set_cookie(
        DEVICE_COOKIE,
        secret,
        max_age=int(DEVICE_LIFETIME.total_seconds()),
        path=DEVICE_PATH,
        httponly=True,
        secure=auth.auth_settings().cookie_secure,
        samesite="strict",
    )
    auth.set_cookie(response, raw, authenticated=True)
    return {"learnerId": learner.id, "alias": learner.alias, "csrfToken": auth.csrf_token(raw)}


@router.post("/device-sessions/resume", operation_id="resumeDeviceSession", openapi_extra=ANON)
def resume(request: Request, response: Response, db: DB):
    secret = request.cookies.get(DEVICE_COOKIE, "")
    digest = auth.token_hash(secret) if re.fullmatch(auth.TOKEN_PATTERN, secret) else None
    current = auth.token_hash(request.state.auth_raw)
    # A binding created before durable cookies were introduced can enroll only
    # while its original authenticated session is still valid.
    condition = DeviceBinding.session_hash == current if request.state.auth_user_id else None
    if digest:
        by_secret = DeviceBinding.resume_hash == digest
        condition = by_secret if condition is None else condition | by_secret
    if condition is None:
        raise not_found()
    learner = db.scalar(
        select(Learner).join(DeviceBinding).where(condition).with_for_update(of=Learner)
    )
    binding = db.get(DeviceBinding, learner.id, populate_existing=True) if learner else None
    if (
        not binding
        or learner.status != "active"
        or not consent_valid(db, learner)
        or request.state.auth_user_id not in (None, learner.practice_user_id)
    ):
        raise not_found()
    if (
        binding.resume_hash is None
        and binding.session_hash == current
        and request.state.auth_user_id
    ):
        secret = secrets.token_urlsafe(32)
    elif (
        not digest
        or binding.resume_hash != digest
        or not binding.resume_until
        or auth.utc(binding.resume_until) <= auth.now()
    ):
        raise not_found()
    return start_device_session(db, learner, binding, request, response, secret)


@router.get("/learners/{id}/device", operation_id="getLearnerDevice")
def get_device(id: ResourceId, request: Request, db: DB):
    learner_access(db, id, request.state.auth_user_id, {"guardian"})
    binding = db.get(DeviceBinding, id)
    session = db.get(AuthSession, binding.session_hash) if binding else None
    if not binding:
        return {"device": None}
    live_access = (
        session
        and min(auth.utc(session.expires_at), auth.utc(session.absolute_expires_at)) > auth.now()
    )
    if not live_access and not (
        binding.resume_until and auth.utc(binding.resume_until) > auth.now()
    ):
        return {"device": None}
    seen = auth.utc(binding.last_seen_at or binding.linked_at)
    if session:
        seen = max(seen, auth.utc(session.expires_at) - auth.IDLE)
    return {
        "device": {
            "name": binding.name,
            "linkedAt": auth.timestamp(binding.linked_at),
            "lastSeenAt": auth.timestamp(seen),
        }
    }


@router.delete("/learners/{id}/device", operation_id="revokeLearnerDevice", status_code=204)
def remove_device(id: ResourceId, request: Request, db: DB):
    learner_access(db, id, request.state.auth_user_id, {"guardian"}, lock=True)
    db.execute(delete(DevicePairing).where(DevicePairing.learner_id == id))
    revoke_device(db, id)
    return Response(status_code=204)
