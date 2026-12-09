import re

from fastapi import Request

from app.core.errors import ProblemError
from app.core.requests import UUID4_PATTERN


def require_if_match(request: Request) -> str:
    """Explicit route dependency: header precedence does not depend on path spelling."""
    tags = request.headers.getlist("if-match")
    if not tags:
        raise ProblemError(428, "PRECONDITION_REQUIRED", "최신 ETag가 필요합니다.")
    if len(tags) != 1 or not re.fullmatch(r'"[^"\r\n]+"', tags[0]):
        raise ProblemError(400, "BAD_REQUEST", "강한 ETag 한 개만 허용합니다.")
    return tags[0]


def require_idempotency_key(request: Request) -> str:
    keys = request.headers.getlist("idempotency-key")
    if len(keys) != 1 or not re.fullmatch(UUID4_PATTERN, keys[0]):
        raise ProblemError(422, "VALIDATION_ERROR", "UUID v4 Idempotency-Key가 필요합니다.")
    return keys[0]
