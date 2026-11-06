import re
import unicodedata
from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request
from fastapi.exceptions import RequestValidationError
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    TypeAdapter,
    ValidationError,
    field_serializer,
    field_validator,
)
from pydantic.alias_generators import to_camel
from sqlalchemy import func, or_, select, true
from sqlalchemy.orm import Session

from app.core.errors import ProblemError
from app.core.requests import ContractRoute, PaginationQuery, ResourceId, no_query, parse_query
from app.db.content import Category, Content
from app.db.session import read_session

router = APIRouter(route_class=ContractRoute)
Kind = Literal["word", "sentence"]
Difficulty = Literal["beginner", "intermediate", "advanced"]


class OutputModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, from_attributes=True)

    @field_validator(
        "name",
        "display_name",
        "description",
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
    def display_text(cls, value, handler):
        value = handler(value)
        if value is None:
            return None
        if any(unicodedata.category(char).startswith("C") for char in value):
            raise ValueError("제어문자는 허용하지 않습니다.")
        if re.search(r"<[^>]*>", value):
            raise ValueError("HTML markup은 허용하지 않습니다.")
        return handler(unicodedata.normalize("NFC", value).strip())


class CategoryOutput(OutputModel):
    id: ResourceId
    code: str = Field(pattern=r"^[a-z][a-z0-9_]{1,39}$")
    name: str = Field(min_length=1, max_length=40)
    description: str = Field(min_length=1, max_length=300)
    sort_order: int = Field(ge=0, le=100000)


class CategoryList(OutputModel):
    items: list[CategoryOutput] = Field(max_length=100)


class GuideImage(OutputModel):
    model_config = ConfigDict(extra="forbid")

    url: str = Field(pattern=r"^https://")
    alt_text: str = Field(min_length=1, max_length=200)


class GuideStep(OutputModel):
    model_config = ConfigDict(extra="forbid")

    order: int = Field(ge=1, le=20)
    instruction: str = Field(min_length=1, max_length=500)
    image: GuideImage | None


class ContentSummary(OutputModel):
    id: ResourceId
    revision: int = Field(ge=1)
    category_id: ResourceId
    kind: Kind
    difficulty: Difficulty
    title: str = Field(min_length=1, max_length=80)
    practice_text: str = Field(min_length=1, max_length=200)
    pronunciation_text: str | None = Field(min_length=1, max_length=200)
    summary: str = Field(min_length=1, max_length=300)
    estimated_seconds: int = Field(ge=5, le=600)
    sort_order: int = Field(ge=0, le=100000)


class ContentDetail(ContentSummary):
    guide_steps: list[GuideStep] = Field(min_length=1, max_length=20)
    updated_at: datetime

    @field_validator("guide_steps")
    @classmethod
    def consecutive_steps(cls, steps: list[GuideStep]) -> list[GuideStep]:
        if [step.order for step in steps] != list(range(1, len(steps) + 1)):
            raise ValueError("가이드 순서는 1부터 연속이어야 합니다.")
        return steps

    @field_serializer("updated_at")
    def utc_timestamp(self, value: datetime) -> str:
        # SQLite는 timezone 정보를 제거한다. 저장 시 UTC인 값만 이 모델에 사용한다.
        if value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


class PageMeta(OutputModel):
    page: int = Field(ge=1)
    page_size: int = Field(ge=1, le=100)
    total_items: int = Field(ge=0)
    total_pages: int = Field(ge=0)


class ContentList(OutputModel):
    items: list[ContentSummary] = Field(max_length=100)
    page: PageMeta


class ContentQuery(PaginationQuery):
    category_id: ResourceId | None = None
    kind: Kind | None = None
    difficulty: Difficulty | None = None
    q: str | None = Field(default=None, min_length=1, max_length=100)

    @field_validator("q")
    @classmethod
    def normalize_search(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if any(unicodedata.category(char).startswith("C") for char in value):
            raise ValueError("제어문자는 허용하지 않습니다.")
        if re.search(r"<[^>]*>", value):
            raise ValueError("HTML markup은 허용하지 않습니다.")
        value = unicodedata.normalize("NFC", value).strip()
        if not 1 <= len(value) <= 100:
            raise ValueError("검색어는 1~100자여야 합니다.")
        return value


def content_query(request: Request) -> ContentQuery:
    return parse_query(request, ContentQuery)


@router.get(
    "/content-categories",
    operation_id="listContentCategories",
    response_model=CategoryList,
    dependencies=[Depends(no_query)],
)
def categories(session: Annotated[Session, Depends(read_session)]) -> CategoryList:
    values = session.scalars(select(Category).order_by(Category.sort_order, Category.id)).all()
    return CategoryList(items=[CategoryOutput.model_validate(value) for value in values])


@router.get("/contents", operation_id="listContents", response_model=ContentList)
def contents(
    query: Annotated[ContentQuery, Depends(content_query)],
    session: Annotated[Session, Depends(read_session)],
) -> ContentList:
    filters = [Content.status == "published"]
    for name in ("category_id", "kind", "difficulty"):
        value = getattr(query, name)
        if value is not None:
            filters.append(getattr(Content, name) == value)
    if query.q is not None:
        escaped = query.q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        filters.append(
            or_(
                Content.title.ilike(f"%{escaped}%", escape="\\"),
                Content.practice_text.ilike(f"%{escaped}%", escape="\\"),
            )
        )
    # 단일 SQL로 총수와 페이지를 읽어 READ COMMITTED에서도 같은 스냅샷을 보장한다.
    # 빈 페이지에서도 총수를 반환하도록 집계 결과에서 페이지를 LEFT JOIN한다.
    filtered = select(Content).where(*filters).cte("filtered_contents")
    totals = select(func.count().label("total_items")).select_from(filtered).cte("totals")
    page = (
        select(filtered)
        .order_by(filtered.c.sort_order, filtered.c.id)
        .offset((query.page - 1) * query.page_size)
        .limit(query.page_size)
        .cte("page_items")
    )
    rows = (
        session.execute(
            select(totals.c.total_items, *page.c)
            .select_from(totals.outerjoin(page, true()))
            .order_by(page.c.sort_order, page.c.id)
        )
        .mappings()
        .all()
    )
    total = rows[0]["total_items"]
    return ContentList(
        items=[ContentSummary.model_validate(row) for row in rows if row["id"] is not None],
        page=PageMeta(
            page=query.page,
            page_size=query.page_size,
            total_items=total,
            total_pages=(total + query.page_size - 1) // query.page_size,
        ),
    )


def validated_content_id(request: Request) -> str:
    try:
        return TypeAdapter(ResourceId).validate_python(request.path_params["contentId"])
    except ValidationError as exc:
        raise RequestValidationError(
            [{**error, "loc": ("path", "contentId")} for error in exc.errors()]
        ) from exc


@router.get(
    "/contents/{contentId}",
    operation_id="getContent",
    response_model=ContentDetail,
    dependencies=[Depends(no_query), Depends(validated_content_id)],
)
def content_detail(
    contentId: ResourceId, session: Annotated[Session, Depends(read_session)]
) -> ContentDetail:
    value = session.scalar(
        select(Content).where(Content.id == contentId, Content.status == "published")
    )
    if value is None:
        raise ProblemError(404, "NOT_FOUND", "요청한 정보를 찾을 수 없습니다.")
    return ContentDetail.model_validate(value)
