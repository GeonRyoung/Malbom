from fastapi import APIRouter, Depends, Request, Response

from app.api.v1.registration import ConsentInput
from app.core import auth, signup
from app.core.account_security import authenticated_user_for_update
from app.core.errors import ProblemError
from app.core.requests import ContractRoute, no_query
from app.db.registration import PolicyConsent

router = APIRouter(route_class=ContractRoute)


@router.post(
    "/users/me/policy-consents",
    operation_id="acceptCurrentPolicies",
    status_code=204,
    dependencies=[Depends(no_query)],
    openapi_extra={"x-audience": "member"},
)
def accept_current_policies(body: ConsentInput, request: Request) -> Response:
    settings = signup.policy_settings()
    if (
        body.terms_version != settings.current_terms_version
        or body.privacy_version != settings.current_privacy_version
    ):
        raise ProblemError(
            409, "POLICY_VERSION_MISMATCH", "현재 정책을 확인하고 다시 동의해 주세요."
        )
    with auth.transaction() as db:
        user = authenticated_user_for_update(db, request)
        if (user.terms_version, user.privacy_version) != (
            body.terms_version,
            body.privacy_version,
        ):
            user.terms_version = body.terms_version
            user.privacy_version = body.privacy_version
            db.add(
                PolicyConsent(
                    user_id=user.id,
                    terms_version=body.terms_version,
                    privacy_version=body.privacy_version,
                    accepted_at=auth.now(),
                )
            )
    return Response(status_code=204)
