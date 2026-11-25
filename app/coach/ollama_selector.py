"""Direct bounded loopback-only Ollama /api/chat client (no tools or proxy)."""

import http.client
import ipaddress
import json
import math
import socket
from threading import Timer
from time import monotonic

from app.coach.selector import Selection

MODEL = "qwen3:8b"
MAX_BODY = 8192


def _interrupt(sock):
    try:
        sock.shutdown(socket.SHUT_RDWR)
    except OSError:
        pass


class OllamaSelector:
    def __init__(self, host="127.0.0.1", port=11434, timeout=8.0):
        address = ipaddress.ip_address(host)
        if not address.is_loopback or type(port) is not int or not 1 <= port <= 65535:
            raise ValueError("numeric loopback endpoint required")
        if not math.isfinite(timeout) or not 0 < timeout <= 30:
            raise ValueError("timeout outside (0, 30] seconds")
        self._host, self._port, self._timeout = str(address), port, timeout

    def __call__(self, selection: Selection) -> str:
        body = json.dumps(
            {
                "model": MODEL,
                "messages": selection.messages(),
                "stream": False,
                "think": False,
                "format": "json",
                "options": {"temperature": 0, "seed": 7, "num_predict": 64, "num_ctx": 4096},
            }
        ).encode()
        conn = http.client.HTTPConnection(self._host, self._port, timeout=self._timeout)
        deadline = monotonic() + self._timeout
        timer = None
        try:
            conn.connect()
            remaining = deadline - monotonic()
            if remaining <= 0:
                raise TimeoutError("local model deadline")
            timer = Timer(remaining, _interrupt, args=(conn.sock,))
            timer.daemon = True
            timer.start()
            conn.request(
                "POST",
                "/api/chat",
                body=body,
                headers={"Content-Type": "application/json", "Connection": "close"},
            )
            with conn.getresponse() as reply:
                if reply.status != 200 or (reply.length is not None and reply.length > MAX_BODY):
                    raise ValueError("local model HTTP response rejected")
                raw = reply.read(MAX_BODY + 1)
            if monotonic() >= deadline:
                raise TimeoutError("local model deadline")
            if len(raw) > MAX_BODY:
                raise ValueError("local model response too large")
            data = json.loads(raw)
            message = data.get("message") if isinstance(data, dict) else None
            if (
                not isinstance(message, dict)
                or message.get("role") != "assistant"
                or message.get("tool_calls")
                or not isinstance(message.get("content"), str)
                or data.get("done") is not True
                or data.get("done_reason") != "stop"
            ):
                raise ValueError("local model response rejected")
            return message["content"]
        finally:
            if timer is not None:
                timer.cancel()
            conn.close()
