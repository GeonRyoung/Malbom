import logging
from uuid import uuid4

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.errors import internal_error_response

logger = logging.getLogger(__name__)


class ResponseContractMiddleware:
    """모든 응답에 X-Request-ID와 Cache-Control: no-store를 붙인다.

    처리하지 못한 예외도 같은 헤더를 가진 문제 응답으로 바꾼다.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        # 클라이언트가 보낸 값을 쓰지 않고 서버에서 생성한다.
        request_id = str(uuid4())
        scope.setdefault("state", {})["request_id"] = request_id
        response_started = False

        async def send_with_headers(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
                headers = MutableHeaders(scope=message)
                headers["X-Request-ID"] = request_id
                headers["Cache-Control"] = "no-store"
            await send(message)

        try:
            await self.app(scope, receive, send_with_headers)
        except Exception as exc:
            logger.error("처리하지 못한 예외 type=%s request_id=%s", type(exc).__name__, request_id)
            if response_started:
                raise
            response = internal_error_response(instance=scope["path"], request_id=request_id)
            await response(scope, receive, send_with_headers)
