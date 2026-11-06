from typing import Literal

from fastapi import APIRouter, Depends, Response
from pydantic import Field, field_validator
from sqlalchemy import select

from app.api.v1.auth import LoginRequest, Timestamp, Token
from app.api.v1.contents import OutputModel
from app.core import auth, signup
from app.core.errors import ProblemError
from app.core.passwords import hasher, verify_password
from app.core.requests import ContractRoute, RequestModel, no_query
from app.db.auth import User
from app.db.registration import ActionToken, PolicyConsent

router = APIRouter(route_class=ContractRoute)


class PolicyDocument(OutputModel):
    version: str = Field(min_length=1, max_length=64)
    document_url: str = Field(pattern=r"^https://")
    effective_at: Timestamp


class CurrentPolicies(OutputModel):
    terms: PolicyDocument
    privacy: PolicyDocument


class ConsentInput(RequestModel):
    terms_version: str = Field(min_length=1, max_length=64)
    privacy_version: str = Field(min_length=1, max_length=64)
    terms_accepted: Literal[True]
    privacy_accepted: Literal[True]

    @field_validator("terms_accepted", "privacy_accepted", mode="before")
    @classmethod
    def explicit_consent(cls, value: bool) -> bool:
        if value is not True:
            raise ValueError("명시적인 동의가 필요합니다.")
        return value


class RegistrationRequest(LoginRequest):
    password: str = Field(
        min_length=15, max_length=128, repr=False, json_schema_extra={"writeOnly": True}
    )
    display_name: str = Field(min_length=2, max_length=30)
    consent: ConsentInput

    @field_validator("display_name", mode="wrap")
    @classmethod
    def normalized_name(cls, value, handler):
        return OutputModel.display_text(value, handler)


class EmailRequest(RequestModel):
    email: str = Field(
        max_length=254, pattern=r"^[\x21-\x7E]+$", json_schema_extra={"format": "email"}
    )

    @field_validator("email")
    @classmethod
    def normalized_email(cls, value: str) -> str:
        return LoginRequest.normalized_email(value)


class EmailVerificationConfirmRequest(RequestModel):
    token: Token = Field(repr=False)
    password: str = Field(
        min_length=1, max_length=128, repr=False, json_schema_extra={"writeOnly": True}
    )


class AcceptedMessage(OutputModel):
    status: Literal["accepted"] = "accepted"
    message: str = "요청을 접수했습니다. 해당하는 경우 인증 메일을 보내드립니다."


@router.get(
    "/policies/current",
    operation_id="getCurrentPolicies",
    response_model=CurrentPolicies,
    dependencies=[Depends(no_query)],
)
def current_policies() -> CurrentPolicies:
    settings = signup.policy_settings()
    return CurrentPolicies(
        terms=PolicyDocument(
            version=settings.current_terms_version,
            document_url=settings.terms_document_url,
            effective_at=auth.timestamp(settings.terms_effective_at),
        ),
        privacy=PolicyDocument(
            version=settings.current_privacy_version,
            document_url=settings.privacy_document_url,
            effective_at=auth.timestamp(settings.privacy_effective_at),
        ),
    )


@router.post(
    "/auth/registrations",
    operation_id="registerUser",
    status_code=202,
    response_model=AcceptedMessage,
    dependencies=[Depends(no_query)],
    openapi_extra={"x-audience": "anonymous"},
)
def register(body: RegistrationRequest) -> AcceptedMessage:
    settings = signup.registration_settings()
    signup.validate_new_password(body.password)
    if (
        body.consent.terms_version != settings.current_terms_version
        or body.consent.privacy_version != settings.current_privacy_version
    ):
        raise ProblemError(
            409, "POLICY_VERSION_MISMATCH", "현재 정책을 확인하고 다시 동의해 주세요."
        )
    # 계정 유무와 관계없이 해시 계산을 수행한다.
    encoded = hasher.hash(body.password)
    with auth.transaction() as db:
        address = signup.lock_address(db, body.email)
        user = db.scalar(select(User).where(User.email == body.email).with_for_update())
        if user is not None and user.email_verified:
            return AcceptedMessage()
        if not signup.reserve_mail(address):
            return AcceptedMessage()
        time = auth.now()
        if user is None:
            user = User(
                email=body.email,
                password_hash=encoded,
                display_name=body.display_name,
                email_verified=False,
                role="member",
                verification_generation=0,
            )
            db.add(user)
        else:
            user.password_hash = encoded
            user.display_name = body.display_name
            user.revision += 1
        user.terms_version = body.consent.terms_version
        user.privacy_version = body.consent.privacy_version
        user.updated_at = time
        user.registration_requested_at = time
        db.flush()
        db.add(
            PolicyConsent(
                user_id=user.id,
                terms_version=user.terms_version,
                privacy_version=user.privacy_version,
                accepted_at=time,
            )
        )
        signup.queue_verification(db, user)
    return AcceptedMessage()


@router.post(
    "/auth/email-verifications",
    operation_id="requestEmailVerification",
    status_code=202,
    response_model=AcceptedMessage,
    dependencies=[Depends(no_query)],
    openapi_extra={"x-audience": "anonymous"},
)
def resend(body: EmailRequest) -> AcceptedMessage:
    signup.registration_settings()
    with auth.transaction() as db:
        address = signup.lock_address(db, body.email)
        user = db.scalar(select(User).where(User.email == body.email).with_for_update())
        if user is not None and not user.email_verified and signup.reserve_mail(address):
            signup.queue_verification(db, user)
    return AcceptedMessage()


def invalid_token() -> ProblemError:
    return ProblemError(400, "INVALID_OR_EXPIRED_TOKEN", "인증 링크가 유효하지 않습니다.")


@router.post(
    "/auth/email-verifications/confirm",
    operation_id="confirmEmailVerification",
    status_code=204,
    dependencies=[Depends(no_query)],
    openapi_extra={"x-audience": "anonymous"},
)
def confirm(body: EmailVerificationConfirmRequest) -> Response:
    error = None
    with auth.transaction() as db:
        digest = auth.token_hash(body.token)
        user_id = db.scalar(select(ActionToken.user_id).where(ActionToken.token_hash == digest))
        if user_id is None:
            raise invalid_token()
        # 가입/워커와 같은 사용자 → 토큰 잠금 순서.
        user = db.scalar(select(User).where(User.id == user_id).with_for_update())
        token = db.scalar(
            select(ActionToken).where(ActionToken.token_hash == digest).with_for_update()
        )
        if (
            user is None
            or user.email_verified
            or token is None
            or token.purpose != signup.PURPOSE
            or token.request_generation != user.verification_generation
            or token.consumed_at is not None
            or token.revoked_at is not None
            or auth.utc(token.expires_at) <= auth.now()
        ):
            raise invalid_token()
        if not verify_password(user.password_hash, body.password):
            token.password_failures += 1
            if token.password_failures >= 5:
                token.revoked_at = auth.now()
            error = ProblemError(
                403, "VERIFICATION_PASSWORD_INVALID", "가입할 때 설정한 비밀번호를 확인해 주세요."
            )
        else:
            token.consumed_at = auth.now()
            user.email_verified = True
            user.revision += 1
            user.updated_at = auth.now()
            signup.invalidate_verification(db, user)
    # 실패 횟수도 커밋한 뒤 오류 응답을 보낸다.
    if error:
        raise error
    return Response(status_code=204)
