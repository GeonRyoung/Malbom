from collections.abc import Mapping
from http import HTTPStatus
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

_HTTP_ERRORS: dict[int, tuple[str, str]] = {
    400: ("BAD_REQUEST", "요청 형식을 확인해 주세요."),
    404: ("NOT_FOUND", "요청한 정보를 찾을 수 없습니다."),
    405: ("METHOD_NOT_ALLOWED", "지원하지 않는 요청 방식입니다."),
    401: ("AUTHENTICATION_REQUIRED", "로그인이 필요합니다."),
    403: ("FORBIDDEN", "권한이 없습니다."),
    413: ("PAYLOAD_TOO_LARGE", "요청 본문은 64KiB 이하여야 합니다."),
    415: ("UNSUPPORTED_MEDIA_TYPE", "JSON 본문만 허용합니다."),
    422: ("VALIDATION_ERROR", "입력값을 확인해 주세요."),
    500: ("INTERNAL_ERROR", "일시적인 오류가 발생했습니다. 잠시 후 다시 시도해 주세요."),
    503: ("SERVICE_UNAVAILABLE", "서비스를 준비 중입니다. 잠시 후 다시 시도해 주세요."),
}


class ProblemError(Exception):
    """계약에 정의된 오류 코드로 응답할 때 사용한다."""

    def __init__(
        self,
        status: int,
        code: str,
        detail: str,
        *,
        headers: Mapping[str, str] | None = None,
        resource_id: str | None = None,
    ) -> None:
        super().__init__(code)
        self.status = status
        self.code = code
        self.detail = detail
        self.headers = headers
        self.resource_id = resource_id


def problem_response(
    *,
    status: int,
    code: str,
    detail: str,
    instance: str,
    request_id: str,
    errors: list[dict[str, str]] | None = None,
    headers: Mapping[str, str] | None = None,
    resource_id: str | None = None,
) -> JSONResponse:
    return JSONResponse(
        status_code=status,
        media_type="application/problem+json",
        headers=headers,
        content={
            "type": "about:blank",
            "title": HTTPStatus(status).phrase,
            "status": status,
            "detail": detail,
            "instance": instance,
            "code": code,
            "requestId": request_id,
            "errors": errors or [],
            "resourceId": resource_id,
        },
    )


def service_unavailable() -> ProblemError:
    code, detail = _HTTP_ERRORS[503]
    return ProblemError(503, code, detail)


def internal_error_response(*, instance: str, request_id: str) -> JSONResponse:
    code, detail = _HTTP_ERRORS[500]
    return problem_response(
        status=500, code=code, detail=detail, instance=instance, request_id=request_id
    )


def _validation_item(error: Mapping[str, Any]) -> dict[str, str]:
    location, *path = error["loc"]
    pointer = (
        "/" + "/".join(str(part).replace("~", "~0").replace("/", "~1") for part in path)
        if path
        else ""
    )
    # 입력값이 응답에 섞이지 않도록 원본 메시지는 쓰지 않는다.
    return {"location": str(location), "field": pointer, "reason": "입력값을 확인해 주세요."}


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ProblemError)
    async def handle_problem(request: Request, exc: ProblemError) -> JSONResponse:
        return problem_response(
            status=exc.status,
            code=exc.code,
            detail=exc.detail,
            resource_id=exc.resource_id,
            instance=request.url.path,
            request_id=request.state.request_id,
            headers={
                **({"WWW-Authenticate": "Session"} if exc.status == 401 else {}),
                **(exc.headers or {}),
            },
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation(request: Request, exc: RequestValidationError) -> JSONResponse:
        if any(error["type"] == "json_invalid" for error in exc.errors()):
            return problem_response(
                status=400,
                code="BAD_REQUEST",
                detail="JSON 형식을 확인해 주세요.",
                instance=request.url.path,
                request_id=request.state.request_id,
            )
        return problem_response(
            status=422,
            code="VALIDATION_ERROR",
            detail="입력값을 확인해 주세요.",
            instance=request.url.path,
            request_id=request.state.request_id,
            errors=[_validation_item(error) for error in exc.errors()],
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        code, detail = _HTTP_ERRORS.get(exc.status_code, _HTTP_ERRORS[400])
        return problem_response(
            status=exc.status_code,
            code=code,
            detail=detail,
            instance=request.url.path,
            request_id=request.state.request_id,
            headers=exc.headers,
        )
