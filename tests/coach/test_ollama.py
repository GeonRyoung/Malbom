import http.client
import json
import unittest
from unittest.mock import Mock, patch

from app.coach.ollama_selector import MAX_BODY, OllamaSelector
from app.coach.selector import Selection


class OllamaTests(unittest.TestCase):
    def setUp(self):
        self.selector = OllamaSelector()
        self.selection = Selection("summary", "무", ("합성 문장입니다.",))
        patcher = patch("app.coach.ollama_selector.http.client.HTTPConnection")
        self.connect = patcher.start()
        self.addCleanup(patcher.stop)
        self.conn = self.connect.return_value
        self.response = Mock(spec=http.client.HTTPResponse)
        self.conn.getresponse.return_value.__enter__.return_value = self.response
        self.response.status, self.response.length = 200, None
        self.body = {
            "message": {"role": "assistant", "content": '{"choice":"c1"}'},
            "done": True,
            "done_reason": "stop",
        }
        self.response.read.return_value = json.dumps(self.body).encode()

    def test_posts_fixed_model_without_tools_and_bounded_read(self):
        self.assertEqual(self.selector(self.selection), '{"choice":"c1"}')
        self.connect.assert_called_once_with("127.0.0.1", 11434, timeout=8.0)
        method, path = self.conn.request.call_args.args
        body = json.loads(self.conn.request.call_args.kwargs["body"])
        self.assertEqual((method, path, body["model"]), ("POST", "/api/chat", "qwen3:8b"))
        self.assertEqual(body["messages"], self.selection.messages())
        self.assertFalse(body["stream"] or body["think"] or "tools" in body)
        self.response.read.assert_called_once_with(MAX_BODY + 1)
        self.conn.close.assert_called_once()

    def test_non_loopback_dns_and_bad_limits_rejected(self):
        for kwargs in (
            {"host": "localhost"},
            {"host": "192.0.2.1"},
            {"host": "::"},
            {"port": 0},
            {"timeout": float("nan")},
            {"timeout": 31},
        ):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                OllamaSelector(**kwargs)
        self.connect.assert_not_called()

    def test_redirect_and_overlong_or_incomplete_response_rejected(self):
        self.response.status = 307
        with self.assertRaises(ValueError):
            self.selector(self.selection)
        self.assertEqual(self.conn.request.call_count, 1)
        self.response.status = 200
        self.response.read.return_value = b"x" * (MAX_BODY + 1)
        with self.assertRaises(ValueError):
            self.selector(self.selection)
        for field, value in (("done", False), ("done_reason", "length")):
            self.response.read.return_value = json.dumps(dict(self.body, **{field: value})).encode()
            with self.assertRaises(ValueError):
                self.selector(self.selection)
        self.body["message"]["tool_calls"] = [{"function": {"name": "ignored"}}]
        self.response.read.return_value = json.dumps(self.body).encode()
        with self.assertRaises(ValueError):
            self.selector(self.selection)

    def test_connect_timeout_closes_connection(self):
        self.conn.connect.side_effect = TimeoutError
        with self.assertRaises(TimeoutError):
            self.selector(self.selection)
        self.conn.request.assert_not_called()
        self.conn.close.assert_called_once()
