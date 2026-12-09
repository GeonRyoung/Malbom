"""Therapist membership, family invitations and versioned guardian consent."""

from datetime import timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core import auth
from app.core.account_security import authenticated_user_for_update
from app.core.errors import ProblemError
from app.core.institution import (
    CONSENT_VERSION,
    REQUIRED_CONSENTS,
    conflict,
    context,
    invitation_token,
    latest_consent,
    learner_access,
    require_membership,
    secret_digest,
)
from app.core.institution_receipts import Creation
from app.core.practice import not_found
from app.core.requests import ContractRoute, RequestModel, ResourceId
from app.core.schemas import EmailAddress
from app.db.auth import User
from app.db.institution import (
    ConsentRecord,
    Institution,
    Invitation,
    Learner,
    Membership,
    TherapistGrant,
    identifier,
)


class MemberRoute(ContractRoute):
    def __init__(self, *args, **kwargs):
        kwargs["openapi_extra"] = {
            "x-audience": "member",
            "x-institution-api": True,
            **(kwargs.get("openapi_extra") or {}),
        }
        super().__init__(*args, **kwargs)


router = APIRouter(route_class=MemberRoute)


def connection(request: Request):
    with auth.transaction() as db:
        if request.method not in ("GET", "HEAD") and request.state.auth_user_id:
            authenticated_user_for_update(db, request)
        request.state.institution_transaction = db
        yield db


DB = Annotated[Session, Depends(connection, scope="function")]


class Join(RequestModel):
    institution_code: str = Field(min_length=6, max_length=80)
    requested_role: Literal["therapist"]


@router.post("/institution-memberships", operation_id="joinInstitution", status_code=201)
def join_institution(body: Join, request: Request, db: DB):
    user = db.get(User, request.state.auth_user_id)
    org = db.scalar(
        select(Institution).where(
            Institution.code_hash == secret_digest("institution", body.institution_code)
        )
    )
    grant = db.get(TherapistGrant, (org.id, user.email)) if org else None
    if not grant:
        raise not_found()
    db.merge(Membership(institution_id=org.id, user_id=user.id, manager=grant.manager))
    return {
        "institutionId": org.id,
        "role": "therapist",
        "status": "active",
        "canManage": grant.manager,
    }


@router.get("/me/context", operation_id="getInstitutionContext")
def get_context(request: Request, db: DB):
    return context(db, request.state.auth_user_id)


class Invite(RequestModel):
    learner_type: Literal["child", "adult"]
    alias: str = Field(min_length=1, max_length=60)
    guardian_email: EmailAddress
    start_assessment: bool = False
    share_results: bool = False


class InviteToken(RequestModel):
    token: str = Field(pattern=r"^[a-f0-9]{64}$")


def invitation_info(row):
    status = row.status
    if status == "pending" and auth.utc(row.expires_at) <= auth.now():
        status = "expired"
    return {
        "invitationId": row.id,
        "learnerId": row.learner_id,
        "status": status,
        "expiresAt": auth.timestamp(row.expires_at),
        "deliveryStatus": row.mail_state,
    }


def renew(row):
    row.generation += 1
    row.expires_at = auth.now() + timedelta(days=2)
    row.token_hash = auth.token_hash(invitation_token(row))
    row.mail_state = "pending"
    row.deliveries = 0
    row.next_delivery = auth.now()


@router.post("/institutions/{org}/invitations", operation_id="inviteFamily", status_code=201)
def invite_family(org: ResourceId, body: Invite, request: Request, db: DB):
    uid = request.state.auth_user_id
    require_membership(db, org, uid)
    creation = Creation(db, request, body)
    if creation.previous is not None:
        return creation.previous
    learner = Learner(
        institution_id=org,
        therapist_id=uid,
        kind=body.learner_type,
        status="invited",
        alias=body.alias,
        share_results=body.share_results,
        plan={"stage": "establishment", "initialAssessment": body.start_assessment},
    )
    db.add(learner)
    db.flush()
    if body.start_assessment:
        from app.api.v1.learning import assign_assessment

        assign_assessment(db, learner, "initial")
    invite = Invitation(
        id=identifier(),
        learner_id=learner.id,
        email=body.guardian_email,
        generation=0,
        status="pending",
    )
    renew(invite)
    db.add(invite)
    return creation.save(invitation_info(invite))


@router.get("/institutions/{org}/invitations", operation_id="listFamilyInvitations")
def list_invites(org: ResourceId, request: Request, db: DB):
    uid = request.state.auth_user_id
    require_membership(db, org, uid)
    rows = db.scalars(
        select(Invitation)
        .join(Learner)
        .where(Learner.institution_id == org, Learner.therapist_id == uid)
        .order_by(Invitation.id)
    )
    return {"items": [invitation_info(r) for r in rows]}


def pending_invitation(db, column, value):
    row = db.scalar(select(Invitation).where(column == value).with_for_update())
    if not row:
        raise not_found()
    if row.status != "pending":
        raise conflict("INVITATION_CLOSED", "이미 사용되거나 취소된 초대입니다.")
    return row


@router.post("/invitations/{invite}/resend", operation_id="resendFamilyInvitation", status_code=202)
def resend(invite: ResourceId, request: Request, db: DB):
    row = pending_invitation(db, Invitation.id, invite)
    learner_access(db, row.learner_id, request.state.auth_user_id, {"therapist"})
    renew(row)
    return invitation_info(row)


@router.delete("/invitations/{invite}", operation_id="cancelFamilyInvitation", status_code=204)
def cancel(invite: ResourceId, request: Request, db: DB):
    row = pending_invitation(db, Invitation.id, invite)
    learner_access(db, row.learner_id, request.state.auth_user_id, {"therapist"})
    row.status = "canceled"
    db.get(Learner, row.learner_id).status = "archived"
    return Response(status_code=204)


def valid_invitation(body, db):
    row = pending_invitation(db, Invitation.token_hash, auth.token_hash(body.token))
    if auth.utc(row.expires_at) <= auth.now():
        raise ProblemError(410, "INVITATION_EXPIRED", "초대가 만료되었습니다.")
    return row


@router.post(
    "/family-invitations/preview",
    operation_id="previewFamilyInvitation",
    openapi_extra={"x-audience": "anonymous"},
)
def preview(body: InviteToken, db: DB):
    row = valid_invitation(body, db)
    learner = db.get(Learner, row.learner_id)
    return {
        "institutionName": db.get(Institution, learner.institution_id).name,
        "alias": learner.alias,
        "expiresAt": auth.timestamp(row.expires_at),
    }


@router.post("/family-invitations/accept", operation_id="acceptFamilyInvitation", status_code=201)
def accept(body: InviteToken, request: Request, db: DB):
    row = valid_invitation(body, db)
    user = db.get(User, request.state.auth_user_id)
    if user.email != row.email:
        raise not_found()
    if db.scalar(select(Learner.id).where(Learner.guardian_id == user.id)):
        raise conflict("FAMILY_ALREADY_LINKED", "이미 연결된 가족이 있습니다.")
    learner = db.get(Learner, row.learner_id)
    if learner.status != "invited":
        raise conflict("INVITATION_CLOSED", "이용자의 초대 상태를 확인하세요.")
    learner.status = "active"
    learner.guardian_id = user.id
    row.status = "accepted"
    return {"familyId": user.id, "learnerId": learner.id, "consentRequired": True}


class Choice(RequestModel):
    kind: Literal[
        "practiceStorage",
        "phoneObservationTransfer",
        "localMediaProcessing",
        "research",
        "therapistAudioReview",
    ]
    accepted: bool


class Consent(RequestModel):
    policy_version: Literal["family-v1"]
    choices: list[Choice] = Field(min_length=3, max_length=5)


def consent_output(record):
    return {
        "policyVersion": CONSENT_VERSION,
        "revision": record.revision if record else 0,
        "choices": record.choices if record else {},
        "updatedAt": auth.timestamp(record.created_at) if record else None,
    }


@router.get("/learners/{id}/consents", operation_id="getLearnerConsent")
def get_consent(id: ResourceId, request: Request, db: DB):
    learner = learner_access(db, id, request.state.auth_user_id, {"guardian"})
    return consent_output(latest_consent(db, learner))


@router.put("/learners/{id}/consents", operation_id="setLearnerConsent")
def set_consent(id: ResourceId, body: Consent, request: Request, db: DB):
    user = request.state.auth_user_id
    learner = learner_access(db, id, user, {"guardian"}, lock=True)
    choices = {c.kind: c.accepted for c in body.choices}
    if len(choices) != len(body.choices) or not REQUIRED_CONSENTS.issubset(choices):
        raise ProblemError(422, "CONSENT_CHOICES_INVALID", "동의 항목을 확인하세요.")
    choices.setdefault("research", False)
    previous = latest_consent(db, learner)
    if previous and previous.choices == choices and previous.version == body.policy_version:
        return consent_output(previous)
    record = ConsentRecord(
        learner_id=id,
        guardian_id=user,
        version=body.policy_version,
        choices=choices,
        revision=previous.revision + 1 if previous else 1,
        created_at=auth.now(),
    )
    db.add(record)
    if not choices.get("therapistAudioReview") or not all(choices[k] for k in REQUIRED_CONSENTS):
        from app.db.attempt import ReviewAudio

        db.execute(delete(ReviewAudio).where(ReviewAudio.learner_id == id))
    if not all(choices[k] for k in REQUIRED_CONSENTS):
        from app.api.v1.devices import revoke_device
        from app.db.device import DevicePairing

        db.execute(delete(DevicePairing).where(DevicePairing.learner_id == id))
        revoke_device(db, id)
    return consent_output(record)
