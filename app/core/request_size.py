import re

from starlette.datastructures import Headers
from starlette.types import ASGIApp, Receive, Scope, Send

from app.core.errors import problem_response

MAX_BODY_BYTES = 64 * 1024
PHONEME_MAX_BODY_BYTES = 1024 * 1024


class RequestSizeMiddleware:
    """Bound request buffering; phoneme arrays have a dedicated 1 MiB limit."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        limit = (
            PHONEME_MAX_BODY_BYTES
            if scope.get("method") == "POST"
            and re.fullmatch(
                r"/api/v1/practice-sessions/[0-9a-fA-F-]{36}/phoneme-reviews", scope["path"]
            )
            else MAX_BODY_BYTES
        )

        async def reject() -> None:
            response = problem_response(
                status=413,
                code="PAYLOAD_TOO_LARGE",
                detail=f"요청 본문은 {limit // 1024}KiB 이하여야 합니다.",
                instance=scope["path"],
                request_id=scope["state"]["request_id"],
            )
            await response(scope, receive, send)

        length = Headers(scope=scope).get("content-length", "")
        # 헤더를 신뢰하지 않고 실제 수신 바이트도 검사한다.
        if length.isascii() and length.isdecimal():
            normalized = length.lstrip("0") or "0"
            if len(normalized) > len(str(limit)) or int(normalized) > limit:
                await reject()
                return
        body = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunk = message.get("body", b"")
            if len(body) + len(chunk) > limit:
                await reject()
                return
            body.extend(chunk)
            if not message.get("more_body", False):
                break

        delivered = False

        async def replay():
            nonlocal delivered
            if not delivered:
                delivered = True
                return {"type": "http.request", "body": bytes(body), "more_body": False}
            return await receive()

        await self.app(scope, replay, send)
