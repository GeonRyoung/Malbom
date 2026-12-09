from fastapi import APIRouter, Depends, Request, Response
from pydantic import Field

from app.core import auth, signup
from app.core.account_security import (
    authenticated_user_for_update,
    check_current_password,
    replace_password,
)
from app.core.errors import ProblemError
from app.core.passwords import verify_password
from app.core.requests import ContractRoute, RequestModel, no_query

router = APIRouter(route_class=ContractRoute)


class PasswordChangeRequest(RequestModel):
    current_password: str = Field(
        min_length=1, max_length=128, repr=False, json_schema_extra={"writeOnly": True}
    )
    new_password: str = Field(
        min_length=15, max_length=128, repr=False, json_schema_extra={"writeOnly": True}
    )


@router.post(
    "/users/me/password",
    operation_id="changePassword",
    status_code=204,
    dependencies=[Depends(no_query)],
    openapi_extra={"x-audience": "member"},
)
def change_password(body: PasswordChangeRequest, request: Request) -> Response:
    with auth.transaction() as db:
        user = authenticated_user_for_update(db, request)
        error = check_current_password(db, user, body.current_password)
        if error is None:
            signup.validate_new_password(body.new_password)
            if verify_password(user.password_hash, body.new_password):
                raise ProblemError(422, "PASSWORD_NOT_ALLOWED", "다른 비밀번호를 사용해 주세요.")
            replace_password(db, user, body.new_password)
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
