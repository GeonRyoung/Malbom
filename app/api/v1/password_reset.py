from fastapi import APIRouter, Depends, Request, Response
from pydantic import Field
from sqlalchemy import delete, select

from app.api.v1.auth import Token
from app.api.v1.registration import AcceptedMessage, EmailRequest, invalid_token
from app.core import auth, signup
from app.core.errors import ProblemError
from app.core.passwords import hasher, verify_password
from app.core.requests import ContractRoute, RequestModel, no_query
from app.db.auth import AuthSession, User
from app.db.registration import ActionToken

router = APIRouter(route_class=ContractRoute)


class PasswordResetRequest(RequestModel):
    token: Token = Field(repr=False, json_schema_extra={"writeOnly": True})
    new_password: str = Field(
        min_length=15, max_length=128, repr=False, json_schema_extra={"writeOnly": True}
    )


@router.post(
    "/auth/password-resets",
    operation_id="requestPasswordReset",
    status_code=202,
    response_model=AcceptedMessage,
    dependencies=[Depends(no_query)],
    openapi_extra={"x-audience": "anonymous"},
)
def request_reset(body: EmailRequest) -> AcceptedMessage:
    signup.mail_settings()
    with auth.transaction() as db:
        address = signup.lock_address(db, body.email)
        user = db.scalar(select(User).where(User.email == body.email).with_for_update())
        if user is not None and user.email_verified and signup.reserve_mail(address):
            signup.queue_action(db, user, purpose=signup.RESET_PURPOSE)
    return AcceptedMessage()


@router.post(
    "/auth/password-resets/confirm",
    operation_id="confirmPasswordReset",
    status_code=204,
    dependencies=[Depends(no_query)],
    openapi_extra={"x-audience": "anonymous"},
)
def confirm_reset(body: PasswordResetRequest, request: Request) -> Response:
    signup.validate_new_password(body.new_password)
    with auth.transaction() as db:
        digest = auth.token_hash(body.token)
        user_id = db.scalar(select(ActionToken.user_id).where(ActionToken.token_hash == digest))
        if user_id is None:
            raise invalid_token()
        # Login and all user mutations lock user first, then session/token rows.
        user = db.scalar(select(User).where(User.id == user_id).with_for_update())
        token = db.scalar(
            select(ActionToken).where(ActionToken.token_hash == digest).with_for_update()
        )
        if (
            user is None
            or not user.email_verified
            or token is None
            or token.purpose != signup.RESET_PURPOSE
            or token.request_generation != user.reset_generation
            or token.consumed_at is not None
            or token.revoked_at is not None
            or auth.utc(token.expires_at) <= auth.now()
        ):
            raise invalid_token()
        if verify_password(user.password_hash, body.new_password):
            raise ProblemError(422, "PASSWORD_NOT_ALLOWED", "다른 비밀번호를 사용해 주세요.")
        user.password_hash = hasher.hash(body.new_password)
        user.revision += 1
        user.updated_at = auth.now()
        token.consumed_at = auth.now()
        signup.invalidate_action(db, user, purpose=signup.RESET_PURPOSE)
        db.execute(delete(AuthSession).where(AuthSession.user_id == user.id))
        # Also remove this browser's anonymous session; never log in automatically.
        db.execute(
            delete(AuthSession).where(
                AuthSession.token_hash == auth.token_hash(request.state.auth_raw),
                AuthSession.user_id.is_(None),
            )
        )
    response = Response(status_code=204)
    response.delete_cookie(
        auth.COOKIE,
        path="/",
        httponly=True,
        secure=auth.auth_settings().cookie_secure,
        samesite="lax",
    )
    return response
