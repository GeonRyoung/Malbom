from typing import Annotated, Literal

from email_validator import EmailNotValidError, validate_email
from fastapi import APIRouter, Depends, Request, Response
from pydantic import Field, field_validator
from sqlalchemy import delete, select

from app.api.v1.contents import OutputModel
from app.core.auth import (
    COOKIE,
    TOKEN_PATTERN,
    csrf_token,
    fail_csrf,
    new_session,
    now,
    rate_limit,
    session_record,
    set_cookie,
    timestamp,
    transaction,
    utc,
)
from app.core.config import get_settings
from app.core.errors import ProblemError
from app.core.passwords import hasher, verify_password
from app.core.requests import ContractRoute, RequestModel, ResourceId, no_query
from app.db.auth import AuthSession, User

router = APIRouter(route_class=ContractRoute)
Token = Annotated[str, Field(pattern=TOKEN_PATTERN, min_length=43, max_length=43)]
Timestamp = Annotated[str, Field(pattern="Z$")]


class LoginRequest(RequestModel):
    email: str = Field(
        max_length=254, pattern=r"^[\x21-\x7E]+$", json_schema_extra={"format": "email"}
    )
    password: str = Field(
        min_length=1, max_length=128, repr=False, json_schema_extra={"writeOnly": True}
    )

    @field_validator("email")
    @classmethod
    def normalized_email(cls, value: str) -> str:
        try:
            validate_email(value, check_deliverability=False, allow_smtputf8=False)
        except EmailNotValidError:
            raise ValueError("이메일 형식을 확인해 주세요.") from None
        return value.lower()


class Preferences(OutputModel):
    large_text: bool
    high_contrast: bool
    reduced_motion: bool


class UserOutput(OutputModel):
    id: ResourceId
    email: str = Field(
        max_length=254, pattern=r"^[\x21-\x7E]+$", json_schema_extra={"format": "email"}
    )
    display_name: str = Field(min_length=2, max_length=30)
    role: Literal["member", "content_admin"]
    email_verified: Literal[True]
    preferences: Preferences
    policy_consent_required: bool
    created_at: Timestamp
    updated_at: Timestamp
    revision: int = Field(ge=1)


def user_output(user: User) -> UserOutput:
    settings = get_settings()
    consent_required = (
        not settings.current_terms_version
        or not settings.current_privacy_version
        or user.terms_version != settings.current_terms_version
        or user.privacy_version != settings.current_privacy_version
    )
    return UserOutput(
        id=user.id,
        email=user.email,
        display_name=user.display_name,
        role=user.role,
        email_verified=user.email_verified,
        preferences=user.preferences,
        policy_consent_required=bool(consent_required),
        revision=user.revision,
        created_at=timestamp(user.created_at),
        updated_at=timestamp(user.updated_at),
    )


class CsrfToken(OutputModel):
    csrf_token: Token
    authenticated: bool
    user_id: ResourceId | None
    expires_at: Timestamp


class LoginResponse(OutputModel):
    user: UserOutput
    csrf_token: Token
    session_expires_at: Timestamp
    absolute_expires_at: Timestamp


@router.get(
    "/auth/csrf",
    operation_id="getCsrfToken",
    response_model=CsrfToken,
    dependencies=[Depends(no_query)],
    openapi_extra={"x-audience": "public"},
)
def get_csrf(request: Request, response: Response) -> CsrfToken:
    raw = request.state.auth_raw
    with transaction() as db:
        record = session_record(db, raw)
        if record is None:
            db.execute(delete(AuthSession).where(AuthSession.expires_at <= now()))
            raw, record = new_session(db)
            set_cookie(response, raw, authenticated=False)
        result = CsrfToken(
            csrf_token=csrf_token(raw),
            authenticated=record.user_id is not None,
            user_id=record.user_id,
            expires_at=timestamp(min(utc(record.expires_at), utc(record.absolute_expires_at))),
        )
    return result


@router.post(
    "/auth/login",
    operation_id="login",
    response_model=LoginResponse,
    dependencies=[Depends(no_query)],
    openapi_extra={"x-audience": "anonymous"},
)
def login(body: LoginRequest, request: Request, response: Response) -> LoginResponse:
    rate_limit("login-email", body.email, 5)
    with transaction() as db:
        # 같은 브라우저의 동시 로그인을 직렬화하여 폐기된 세션을 재사용하지 않는다.
        previous = session_record(db, request.state.auth_raw, lock=True)
        if previous is None:
            raise fail_csrf()
        user = db.scalar(select(User).where(User.email == body.email).with_for_update())
        if not verify_password(user.password_hash if user else None, body.password):
            raise ProblemError(401, "INVALID_CREDENTIALS", "이메일 또는 비밀번호를 확인해 주세요.")
        if not user.email_verified:
            raise ProblemError(403, "EMAIL_VERIFICATION_REQUIRED", "이메일 인증이 필요합니다.")
        if hasher.check_needs_rehash(user.password_hash):
            user.password_hash = hasher.hash(body.password)
        db.delete(previous)
        raw, record = new_session(db, user.id)
        result = LoginResponse(
            user=user_output(user),
            csrf_token=csrf_token(raw),
            session_expires_at=timestamp(record.expires_at),
            absolute_expires_at=timestamp(record.absolute_expires_at),
        )
    set_cookie(response, raw, authenticated=True)
    return result


@router.post(
    "/auth/logout",
    operation_id="logout",
    status_code=204,
    dependencies=[Depends(no_query)],
    openapi_extra={"x-audience": "anonymous"},
)
def logout(request: Request) -> Response:
    with transaction() as db:
        record = session_record(db, request.state.auth_raw, lock=True)
        if record is None:
            raise fail_csrf()
        db.execute(delete(AuthSession).where(AuthSession.token_hash == record.token_hash))
    response = Response(status_code=204)
    response.delete_cookie(
        COOKIE, path="/", httponly=True, secure=get_settings().cookie_secure, samesite="lax"
    )
    return response


@router.get(
    "/users/me",
    operation_id="getMe",
    response_model=UserOutput,
    dependencies=[Depends(no_query)],
    openapi_extra={"x-audience": "member"},
)
def get_me(request: Request, response: Response) -> UserOutput:
    with transaction() as db:
        record = session_record(db, request.state.auth_raw)
        if record is None or record.user_id is None:
            raise ProblemError(401, "AUTHENTICATION_REQUIRED", "로그인이 필요합니다.")
        output = user_output(db.get(User, record.user_id))
    response.headers["ETag"] = (
        f'"profile:{output.id}:r{output.revision}:pc{int(output.policy_consent_required)}"'
    )
    return output
