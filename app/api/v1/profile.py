from fastapi import APIRouter, Depends, Request, Response
from pydantic import Field, field_validator, model_validator

from app.api.v1.auth import UserOutput, profile_etag, user_output
from app.core import auth
from app.core.account_security import authenticated_user_for_update
from app.core.errors import ProblemError
from app.core.preconditions import require_if_match
from app.core.requests import ContractRoute, RequestModel, no_query
from app.core.schemas import OutputModel

router = APIRouter(route_class=ContractRoute)


class PreferencesInput(RequestModel):
    large_text: bool
    high_contrast: bool
    reduced_motion: bool


class ProfileUpdateRequest(RequestModel):
    # Omitted values have a sentinel default; explicitly supplied null still fails validation.
    display_name: str = Field(
        default=None,
        min_length=2,
        max_length=30,
        json_schema_extra=lambda schema: schema.pop("default", None),
    )
    preferences: PreferencesInput = Field(
        default=None, json_schema_extra=lambda schema: schema.pop("default", None)
    )
    model_config = {"json_schema_extra": {"minProperties": 1}}

    @model_validator(mode="before")
    @classmethod
    def not_empty(cls, value):
        if value == {}:
            raise ValueError("수정할 필드를 하나 이상 보내 주세요.")
        return value

    @field_validator("display_name", mode="wrap")
    @classmethod
    def normalized_name(cls, value, handler):
        return OutputModel.display_text(value, handler)


@router.patch(
    "/users/me",
    operation_id="updateMe",
    response_model=UserOutput,
    dependencies=[Depends(require_if_match), Depends(no_query)],
    openapi_extra={"x-audience": "member"},
)
def update_me(body: ProfileUpdateRequest, request: Request, response: Response) -> UserOutput:
    with auth.transaction() as db:
        user = authenticated_user_for_update(db, request)
        if request.headers["if-match"] != profile_etag(user_output(user)):
            raise ProblemError(412, "REVISION_MISMATCH", "최신 프로필을 다시 조회해 주세요.")
        changes = body.model_dump(by_alias=False, exclude_unset=True)
        if "preferences" in changes:
            changes["preferences"] = body.preferences.model_dump(by_alias=True)
        if any(getattr(user, key) != value for key, value in changes.items()):
            for key, value in changes.items():
                setattr(user, key, value)
            user.revision += 1
            user.updated_at = auth.now()
        output = user_output(user)
    response.headers["ETag"] = profile_etag(output)
    return output
