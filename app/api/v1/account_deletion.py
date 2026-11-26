from typing import Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import Field
from sqlalchemy import delete, select

from app.core import auth, signup
from app.core.account_security import authenticated_user_for_update, check_current_password
from app.core.errors import ProblemError
from app.core.requests import ContractRoute, RequestModel, no_query
from app.db.attempt import PracticeAttempt, ReviewAudio
from app.db.auth import AuthSession, PasswordFailure, User
from app.db.institution import Learner
from app.db.practice import IdempotencyResult, PracticeSession
from app.db.registration import ActionToken, MailJob, PolicyConsent, SignupAddress

router = APIRouter(route_class=ContractRoute)


class AccountDeletionRequest(RequestModel):
    current_password: str = Field(
        min_length=1, max_length=128, repr=False, json_schema_extra={"writeOnly": True}
    )
    confirmation: Literal["DELETE"]


def delete_account_data(db, user):
    # Explicit child-first deletion also works in SQLite without FK enforcement.
    sessions = select(PracticeSession.id).where(PracticeSession.user_id == user.id)
    children = select(Learner.id).where(
        (Learner.guardian_id == user.id) | (Learner.practice_user_id == user.id)
    )
    db.execute(delete(ReviewAudio).where(ReviewAudio.learner_id.in_(children)))
    db.execute(delete(PracticeAttempt).where(PracticeAttempt.session_id.in_(sessions)))
    for model in (
        IdempotencyResult,
        PracticeSession,
        ActionToken,
        MailJob,
        PolicyConsent,
        AuthSession,
        PasswordFailure,
    ):
        db.execute(delete(model).where(model.user_id == user.id))
    db.execute(delete(SignupAddress).where(SignupAddress.key == signup.address_key(user.email)))
    db.delete(user)
    db.flush()


@router.post(
    "/users/me/deletion",
    operation_id="deleteMyAccount",
    status_code=204,
    dependencies=[Depends(no_query)],
    openapi_extra={"x-audience": "member"},
)
def delete_my_account(body: AccountDeletionRequest, request: Request) -> Response:
    with auth.transaction() as db:
        email = db.scalar(select(User.email).where(User.id == request.state.auth_user_id))
        if email is None:
            raise ProblemError(401, "AUTHENTICATION_REQUIRED", "로그인이 필요합니다.")
        # Same order as signup/resend/worker: address -> user -> children.
        signup.lock_address(db, email)
        user = authenticated_user_for_update(db, request)
        error = check_current_password(db, user, body.current_password)
        if error is None:
            delete_account_data(db, user)
    if error is not None:
        raise error
    response = Response(status_code=204)
    response.delete_cookie(
        auth.COOKIE,
        path="/",
        httponly=True,
        secure=auth.auth_settings().cookie_secure,
        samesite="lax",
    )
    return response
