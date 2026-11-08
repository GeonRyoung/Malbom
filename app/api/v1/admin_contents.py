import copy
import unicodedata
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, Request, Response
from pydantic import Field, ValidationError, create_model, field_validator, model_validator
from sqlalchemy import or_, select

from app.api.v1.contents import ContentQuery, ContentSummary, Difficulty, GuideStep, Kind
from app.core import auth
from app.core.account_security import authenticated_user_for_update
from app.core.config import get_settings
from app.core.errors import ProblemError
from app.core.practice import begin_write, database_now, not_found, save_result
from app.core.preconditions import require_idempotency_key, require_if_match
from app.core.requests import ContractRoute, RequestModel, ResourceId, no_query, parse_query
from app.core.schemas import OutputModel, PageMeta, Timestamp
from app.db.content import Category, Content
from app.db.pagination import page_rows

router = APIRouter(route_class=ContractRoute)
Status = Literal["draft", "published", "archived"]


class TextInput(RequestModel):
    @field_validator(
        "title",
        "practice_text",
        "pronunciation_text",
        "summary",
        "instruction",
        "alt_text",
        mode="wrap",
        check_fields=False,
    )
    @classmethod
    def text(cls, value, handler):
        return OutputModel.display_text(value, handler)


class GuideImageInput(TextInput):
    url: str = Field(json_schema_extra={"pattern": "^https://", "format": "uri"})
    alt_text: str = Field(min_length=1, max_length=200)

    @field_validator("url")
    @classmethod
    def approved_url(cls, value):
        try:
            parsed = urlsplit(value)
            allowed = {host.lower() for host in get_settings().content_image_hosts}
            valid = (
                value.startswith("https://")
                and parsed.hostname in allowed
                and parsed.port in (None, 443)
                and not parsed.username
                and not parsed.password
                and not parsed.fragment
                and "\\" not in value
                and not any(c.isspace() or unicodedata.category(c).startswith("C") for c in value)
            )
        except ValueError:
            valid = False
        if not valid:
            raise ProblemError(
                422, "IMAGE_URL_NOT_ALLOWED", "승인된 HTTPS 이미지 주소가 필요합니다."
            )
        return value


class GuideStepInput(TextInput):
    order: int = Field(ge=1, le=20)
    instruction: str = Field(min_length=1, max_length=500)
    image: GuideImageInput | None


class ContentCreateRequest(TextInput):
    category_id: ResourceId
    kind: Kind
    difficulty: Difficulty
    title: str = Field(min_length=1, max_length=80)
    practice_text: str = Field(min_length=1, max_length=200)
    pronunciation_text: str | None = Field(min_length=1, max_length=200)
    summary: str = Field(min_length=1, max_length=300)
    estimated_seconds: int = Field(ge=5, le=600)
    sort_order: int = Field(ge=0, le=100000)
    guide_steps: list[GuideStepInput] = Field(max_length=20)

    @model_validator(mode="before")
    @classmethod
    def not_empty(cls, value):
        if value == {}:
            raise ValueError("필드를 하나 이상 보내 주세요.")
        return value

    @field_validator("guide_steps")
    @classmethod
    def consecutive_steps(cls, value):
        if [step.order for step in value] != list(range(1, len(value) + 1)):
            raise ProblemError(422, "GUIDE_ORDER_INVALID", "가이드 순서는 1부터 연속이어야 합니다.")
        return value


def patch_model():
    fields = {}
    for name, field in ContentCreateRequest.model_fields.items():
        optional = copy.deepcopy(field)
        optional.default = None
        optional.json_schema_extra = lambda schema: schema.pop("default", None)
        fields[name] = (field.annotation, optional)
    # Defaults permit omission, while the original annotations still reject explicit null.
    model = create_model("ContentUpdateRequest", __base__=ContentCreateRequest, **fields)
    model.model_config["json_schema_extra"] = {"minProperties": 1}
    return model


ContentUpdateRequest = patch_model()


class AdminContent(ContentSummary):
    guide_steps: list[GuideStep] = Field(max_length=20)
    status: Status
    created_at: Timestamp
    updated_at: Timestamp


class AdminContentList(OutputModel):
    items: list[AdminContent] = Field(max_length=100)
    page: PageMeta


class AdminContentQuery(ContentQuery):
    status: Status | None = None


def admin_query(request: Request):
    return parse_query(request, AdminContentQuery)


def output(row):
    data = (
        row
        if isinstance(row, dict)
        else {key: getattr(row, key) for key in AdminContent.model_fields}
    )
    return AdminContent(
        **{
            **data,
            "created_at": auth.timestamp(data["created_at"]),
            "updated_at": auth.timestamp(data["updated_at"]),
        }
    )


def etag(value):
    return f'"admin-content:{value.id}:r{value.revision}:{value.status}"'


def require_admin(db, request):
    user = authenticated_user_for_update(db, request)
    if user.role != "content_admin":
        raise ProblemError(403, "FORBIDDEN", "관리자 권한이 필요합니다.")
    return user


def content_row(db, content_id, *, lock=False):
    stmt = select(Content).where(Content.id == content_id)
    row = db.scalar(stmt.with_for_update() if lock else stmt)
    if row is None:
        raise not_found()
    return row


def validate_content(db, values, *, publishing=False):
    if db.get(Category, values["category_id"]) is None:
        code = "CONTENT_NOT_PUBLISHABLE" if publishing else "CATEGORY_NOT_FOUND"
        raise ProblemError(409 if publishing else 422, code, "카테고리를 확인해 주세요.")
    if publishing:
        try:
            # Recheck stored data and current image allowlist before publishing.
            ContentCreateRequest.model_validate(
                {ContentCreateRequest.model_fields[k].alias: v for k, v in values.items()}
            )
            if not values["guide_steps"]:
                raise ValueError("Empty guide")
        except (ValidationError, ValueError, ProblemError):
            raise ProblemError(
                409, "CONTENT_NOT_PUBLISHABLE", "게시 요건을 확인해 주세요."
            ) from None


@router.get(
    "/admin/contents",
    operation_id="adminListContents",
    response_model=AdminContentList,
    openapi_extra={"x-audience": "admin"},
)
def list_contents(request: Request, query: Annotated[AdminContentQuery, Depends(admin_query)]):
    with auth.transaction() as db:
        filters = []
        for name in ("category_id", "kind", "difficulty", "status"):
            if getattr(query, name) is not None:
                filters.append(getattr(Content, name) == getattr(query, name))
        if query.q:
            escaped = query.q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            filters.append(
                or_(
                    Content.title.ilike(f"%{escaped}%", escape="\\"),
                    Content.practice_text.ilike(f"%{escaped}%", escape="\\"),
                )
            )
        rows, total = page_rows(
            db,
            select(Content).where(*filters),
            order=(("sort_order", False), ("id", False)),
            page=query.page,
            page_size=query.page_size,
        )
        return AdminContentList(
            items=[output(dict(row)) for row in rows],
            page=PageMeta(
                page=query.page,
                page_size=query.page_size,
                total_items=total,
                total_pages=(total + query.page_size - 1) // query.page_size,
            ),
        )


@router.get(
    "/admin/contents/{contentId}",
    operation_id="adminGetContent",
    response_model=AdminContent,
    dependencies=[Depends(no_query)],
    openapi_extra={"x-audience": "admin"},
)
def get_content(contentId: ResourceId, response: Response):
    with auth.transaction() as db:
        value = output(content_row(db, contentId))
    response.headers["ETag"] = etag(value)
    return value


@router.post(
    "/admin/contents",
    operation_id="adminCreateContent",
    status_code=201,
    response_model=AdminContent,
    dependencies=[Depends(require_idempotency_key), Depends(no_query)],
    openapi_extra={"x-audience": "admin"},
)
def create_content(body: ContentCreateRequest, request: Request):
    with auth.transaction() as db:
        _, time, fingerprint, replay = begin_write(
            db, request, body.model_dump(by_alias=True), admin=True
        )
        if replay is not None:
            return replay
        values = body.model_dump()
        # JSON guide fields use wire names, matching public output and session snapshots.
        values["guide_steps"] = [step.model_dump(by_alias=True) for step in body.guide_steps]
        validate_content(db, values)
        row = Content(**values, status="draft", revision=1, created_at=time, updated_at=time)
        db.add(row)
        db.flush()
        value = output(row)
        return save_result(
            db,
            request,
            fingerprint,
            row,
            value.model_dump(by_alias=True),
            {"ETag": etag(value), "Location": f"/api/v1/admin/contents/{row.id}"},
            201,
            content=True,
        )


def modify(db, request, content_id, *, body=None, target=None):
    require_admin(db, request)
    row = content_row(db, content_id, lock=True)
    if request.headers["if-match"] != etag(output(row)):
        raise ProblemError(412, "REVISION_MISMATCH", "최신 콘텐츠를 다시 조회해 주세요.")
    if row.status == "archived" and target != "archived":
        raise ProblemError(409, "CONTENT_ARCHIVED", "보관한 콘텐츠는 변경할 수 없습니다.")
    changes = {}
    if body is not None:
        changes = body.model_dump(exclude_unset=True)
        if "guide_steps" in changes:
            changes["guide_steps"] = [step.model_dump(by_alias=True) for step in body.guide_steps]
        values = {
            key: changes.get(key, getattr(row, key)) for key in ContentCreateRequest.model_fields
        }
        validate_content(db, values)
        if row.status == "published":
            validate_content(db, values, publishing=True)
    elif target == "published" and row.status != "published":
        values = {key: getattr(row, key) for key in ContentCreateRequest.model_fields}
        validate_content(db, values, publishing=True)
    if target:
        changes["status"] = target
    if any(getattr(row, key) != value for key, value in changes.items()):
        for key, value in changes.items():
            setattr(row, key, value)
        row.revision += 1
        row.updated_at = database_now(db)
    return output(row)


@router.patch(
    "/admin/contents/{contentId}",
    operation_id="adminUpdateContent",
    response_model=AdminContent,
    dependencies=[Depends(require_if_match), Depends(no_query)],
    openapi_extra={"x-audience": "admin"},
)
def update_content(
    contentId: ResourceId, body: ContentUpdateRequest, request: Request, response: Response
):
    with auth.transaction() as db:
        value = modify(db, request, contentId, body=body)
    response.headers["ETag"] = etag(value)
    return value


def transition(request, response, content_id, target):
    with auth.transaction() as db:
        value = modify(db, request, content_id, target=target)
    response.headers["ETag"] = etag(value)
    return value


@router.post(
    "/admin/contents/{contentId}/publish",
    operation_id="adminPublishContent",
    response_model=AdminContent,
    dependencies=[Depends(require_if_match), Depends(no_query)],
    openapi_extra={"x-audience": "admin"},
)
def publish_content(contentId: ResourceId, request: Request, response: Response):
    return transition(request, response, contentId, "published")


@router.post(
    "/admin/contents/{contentId}/archive",
    operation_id="adminArchiveContent",
    response_model=AdminContent,
    dependencies=[Depends(require_if_match), Depends(no_query)],
    openapi_extra={"x-audience": "admin"},
)
def archive_content(contentId: ResourceId, request: Request, response: Response):
    return transition(request, response, contentId, "archived")
