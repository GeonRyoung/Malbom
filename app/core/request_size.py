from starlette.datastructures import Headers
from starlette.types import ASGIApp, Receive, Scope, Send

from app.core.errors import problem_response

MAX_BODY_BYTES = 64 * 1024


class RequestSizeMiddleware:
    """본문을 최대 64KiB까지만 버퍼링한다. Content-Length 없는 요청도 검사한다."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def reject() -> None:
            response = problem_response(
                status=413,
                code="PAYLOAD_TOO_LARGE",
                detail="요청 본문은 64KiB 이하여야 합니다.",
                instance=scope["path"],
                request_id=scope["state"]["request_id"],
            )
            await response(scope, receive, send)

        length = Headers(scope=scope).get("content-length", "")
        # 헤더를 신뢰하지 않고 실제 수신 바이트도 검사한다.
        if length.isascii() and length.isdecimal():
            normalized = length.lstrip("0") or "0"
            if len(normalized) > 5 or int(normalized) > MAX_BODY_BYTES:
                await reject()
                return
        body = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunk = message.get("body", b"")
            if len(body) + len(chunk) > MAX_BODY_BYTES:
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
