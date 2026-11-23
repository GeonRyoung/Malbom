import json
import math
import re
from collections.abc import Awaitable, Callable
from typing import Annotated

from fastapi import Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, ValidationError
from pydantic.alias_generators import to_camel
from starlette.concurrency import run_in_threadpool

from app.core.errors import ProblemError

UUID4_PATTERN = r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
ResourceId = Annotated[str, Field(strict=True, pattern=UUID4_PATTERN)]


class RequestModel(BaseModel):
    """JSON 입력은 camelCase만 허용하고 타입 변환과 추가 속성을 거부한다."""

    model_config = ConfigDict(
        extra="forbid", strict=True, alias_generator=to_camel, validate_by_name=False
    )


def _query_integer(value: object) -> object:
    if isinstance(value, str):
        # 페이지 값은 최대 100000. 매우 긴 숫자도 int() 제한으로 500이 되지 않게 한다.
        digits = value.lstrip("0") or "0"
        if not re.fullmatch(r"[0-9]+", value) or len(digits) > 6:
            raise ValueError("정수 형식의 페이지 값을 입력해 주세요.")
        return int(digits)
    return value


QueryInteger = Annotated[int, BeforeValidator(_query_integer)]


class PaginationQuery(RequestModel):
    page: QueryInteger = Field(default=1, ge=1, le=100000)
    page_size: QueryInteger = Field(default=20, ge=1, le=100)


class EmptyQuery(RequestModel):
    pass


def parse_query[QueryModel: RequestModel](request: Request, model: type[QueryModel]) -> QueryModel:
    """인증/CSRF dependency 뒤에서 호출한다. 단일 query 중복은 값이 같아도 거부한다."""
    seen: set[str] = set()
    errors = []
    for key, value in request.query_params.multi_items():
        if key in seen:
            errors.append({"type": "extra_forbidden", "loc": ("query", key), "input": value})
        seen.add(key)
    if errors:
        raise RequestValidationError(errors)
    try:
        return model.model_validate(dict(request.query_params))
    except ValidationError as exc:
        raise RequestValidationError(
            [{**error, "loc": ("query", *error["loc"])} for error in exc.errors()]
        ) from exc


def no_query(request: Request) -> None:
    parse_query(request, EmptyQuery)


def pagination_query(request: Request) -> PaginationQuery:
    return parse_query(request, PaginationQuery)


def _reject_constant(value: str) -> None:
    # Python json은 기본적으로 NaN/Infinity를 허용하지만 JSON 계약은 허용하지 않는다.
    raise ValueError("JSON 상수가 아닙니다.")


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON property")
        result[key] = value
    return result


def _finite_float(value):
    number = float(value)
    if not math.isfinite(number):
        raise ValueError("Non-finite JSON number")
    return number


def validate_json(body):
    value = json.loads(
        body.decode("utf-8"),
        parse_constant=_reject_constant,
        parse_float=_finite_float,
        object_pairs_hook=_unique_object,
    )
    # Escaped lone surrogates pass json.loads but fail UTF-8 encoding in responses,
    # password hashing or DB drivers. Valid surrogate pairs have already been combined.
    pending = [value]
    while pending:
        item = pending.pop()
        if isinstance(item, str):
            item.encode("utf-8")
        elif isinstance(item, dict):
            pending.extend(item)
            pending.extend(item.values())
        elif isinstance(item, list):
            pending.extend(item)


class ContractRoute(APIRoute):
    """인증 dependency 전에 본문 유무, 매체 유형, JSON 구문을 검사한다.

    본문 크기는 RequestSizeMiddleware가 먼저 제한한다. query/body의 업무 스키마
    검증은 인증 뒤 dependency/FastAPI 단계에 남긴다.
    """

    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        handler = super().get_route_handler()
        has_body = self.body_field is not None

        async def checked(request: Request) -> Response:
            body = await request.body()
            if body and not has_body:
                raise ProblemError(400, "BAD_REQUEST", "요청 본문을 보내지 않아야 합니다.")
            if body:
                media_type = request.headers.get("content-type", "").split(";", 1)[0].strip()
                if media_type.lower() != "application/json":
                    raise ProblemError(415, "UNSUPPORTED_MEDIA_TYPE", "JSON 본문만 허용합니다.")
                try:
                    validate_json(body)
                except (ValueError, RecursionError):
                    raise ProblemError(400, "BAD_REQUEST", "JSON 형식을 확인해 주세요.") from None
            from app.core.auth import prepare_request, refresh_idle

            audience = (self.openapi_extra or {}).get("x-audience", "public")
            await run_in_threadpool(prepare_request, request, audience, self.operation_id)
            response = await handler(request)
            await run_in_threadpool(refresh_idle, request, response)
            return response

        return checked
