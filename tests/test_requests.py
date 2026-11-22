import asyncio
from typing import Annotated

import pytest
from fastapi import APIRouter, Depends
from fastapi.testclient import TestClient

from app.core.errors import ProblemError
from app.core.request_size import MAX_BODY_BYTES, RequestSizeMiddleware
from app.core.requests import (
    ContractRoute,
    PaginationQuery,
    RequestModel,
    ResourceId,
    pagination_query,
)
from app.main import create_app
from tests.test_errors import assert_problem

PATH = "/api/v1/_test/body"


class NestedInput(RequestModel):
    item_id: ResourceId


class ExampleInput(RequestModel):
    practice_duration_ms: int
    text: str = ""
    nested: NestedInput | None = None


@pytest.fixture
def request_client():
    app = create_app()
    router = APIRouter(route_class=ContractRoute)

    @router.post(PATH)
    def body(value: ExampleInput):
        return value.model_dump(by_alias=True)

    @router.get("/api/v1/_test/pages")
    def pages(query: Annotated[PaginationQuery, Depends(pagination_query)]):
        return query.model_dump(by_alias=True)

    def authenticated():
        raise ProblemError(401, "AUTHENTICATION_REQUIRED", "로그인이 필요합니다.")

    @router.post("/api/v1/_test/private", dependencies=[Depends(authenticated)])
    def private(value: ExampleInput):
        return value

    app.include_router(router)
    return TestClient(app)


@pytest.mark.parametrize("value", ["1000", 1000.0, True, None])
def test_body_integer_does_not_coerce(request_client, value):
    response = request_client.post(PATH, json={"practiceDurationMs": value})
    assert_problem(response, status=422, code="VALIDATION_ERROR", instance=PATH)


@pytest.mark.parametrize("extra", ["audio", "video", "score", "practice_duration_ms"])
def test_unknown_body_properties_rejected(request_client, extra):
    response = request_client.post(PATH, json={"practiceDurationMs": 1000, extra: "secret"})
    assert_problem(response, status=422, code="VALIDATION_ERROR", instance=PATH)
    assert "secret" not in response.text


def test_valid_body_and_nested_camel_case(request_client):
    payload = {
        "practiceDurationMs": 1000,
        "nested": {"itemId": "33333333-3333-4333-8333-333333333333"},
    }
    response = request_client.post(PATH, json=payload)
    assert response.status_code == 200
    assert response.json() == {**payload, "text": ""}
    payload["nested"]["extra"] = 1
    assert request_client.post(PATH, json=payload).status_code == 422


@pytest.mark.parametrize(
    "value",
    ["33333333-3333-1333-8333-333333333333", "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA", "bad"],
)
def test_resource_id_requires_lowercase_uuid4(request_client, value):
    response = request_client.post(
        PATH, json={"practiceDurationMs": 1, "nested": {"itemId": value}}
    )
    assert response.status_code == 422


@pytest.mark.parametrize(
    "body", [b'{"secret":', b"\xff", b'{"practiceDurationMs":NaN}', b"[" * 2000]
)
def test_invalid_json_returns_safe_400(request_client, body):
    response = request_client.post(PATH, content=body, headers={"Content-Type": "application/json"})
    assert_problem(response, status=400, code="BAD_REQUEST", instance=PATH)
    assert "secret" not in response.text


@pytest.mark.parametrize(
    "body",
    [
        b'{"practiceDurationMs":1,"text":"\\ud800"}',
        b'{"practiceDurationMs":1,"\\udfff":"secret"}',
        b'{"practiceDurationMs":1,"text":"first","text":"second"}',
        b'{"practiceDurationMs":1,"nested":{"itemId":"first","itemId":"second"}}',
        b'{"practiceDurationMs":1,"text":1e999}',
    ],
)
def test_ambiguous_or_unencodable_json_rejected(request_client, body):
    response = request_client.post(PATH, content=body, headers={"Content-Type": "application/json"})
    assert_problem(response, status=400, code="BAD_REQUEST", instance=PATH)


def test_json_surrogate_pair_and_escaped_backslash_are_preserved(request_client):
    response = request_client.post(
        PATH,
        content=b'{"practiceDurationMs":1,"text":"\\ud83d\\ude00 \\\\ud800"}',
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 200
    assert response.json()["text"] == "😀 \\ud800"


@pytest.mark.parametrize("media", [None, "text/plain", "application/merge-patch+json"])
def test_non_json_media_rejected(request_client, media):
    headers = {} if media is None else {"Content-Type": media}
    response = request_client.post(PATH, content=b'{"practiceDurationMs":1}', headers=headers)
    assert_problem(response, status=415, code="UNSUPPORTED_MEDIA_TYPE", instance=PATH)


def test_json_utf8_charset_allowed(request_client):
    response = request_client.post(
        PATH,
        content='{"practiceDurationMs":1,"text":"한글"}'.encode(),
        headers={"Content-Type": "application/json; charset=utf-8"},
    )
    assert response.status_code == 200


def test_empty_required_body_is_validation_error(request_client):
    response = request_client.post(PATH)
    assert_problem(response, status=422, code="VALIDATION_ERROR", instance=PATH)


def test_no_body_operation_rejects_even_whitespace(client):
    response = client.request("GET", "/api/v1/health", content=b" ")
    assert_problem(response, status=400, code="BAD_REQUEST", instance="/api/v1/health")


@pytest.mark.parametrize("query", ["unexpected=secret", "x=1&x=1"])
def test_health_rejects_unknown_query_before_readiness(client, query):
    response = client.get("/api/v1/health?" + query)
    assert_problem(response, status=422, code="VALIDATION_ERROR", instance="/api/v1/health")
    assert "secret" not in response.text


@pytest.mark.parametrize(
    "query",
    [
        "page=1&page=1",
        "page=1&page=2",
        "pageSize=1&pageSize=2",
        "page_size=1",
        "other=1",
        "page=1.0",
        "page=1e2",
        "page=+1",
        "page=%2B1",
        "page=-1",
        "page=",
        "page=0",
        "page=100001",
        "pageSize=101",
        "page=１２",
        "page=" + "9" * 5000,
    ],
)
def test_query_invalid_values(request_client, query):
    path = "/api/v1/_test/pages"
    response = request_client.get(path + "?" + query)
    assert_problem(response, status=422, code="VALIDATION_ERROR", instance=path)


def test_pagination_defaults_and_boundaries(request_client):
    path = "/api/v1/_test/pages"
    assert request_client.get(path).json() == {"page": 1, "pageSize": 20}
    assert request_client.get(path + "?page=100000&pageSize=100").json() == {
        "page": 100000,
        "pageSize": 100,
    }


def test_request_size_boundary(request_client):
    prefix = b'{"practiceDurationMs":1,"text":"'
    body = prefix + b"a" * (MAX_BODY_BYTES - len(prefix) - 2) + b'"}'
    headers = {"Content-Type": "application/json"}
    assert request_client.post(PATH, content=body, headers=headers).status_code == 200
    response = request_client.post(PATH, content=body + b" ", headers=headers)
    assert_problem(response, status=413, code="PAYLOAD_TOO_LARGE", instance=PATH)


@pytest.mark.parametrize("length", [None, b"1", b"65537"])
def test_size_guard_checks_stream_and_stops_before_downstream(length):
    async def exercise():
        received = 0
        sent = []
        downstream = False

        async def app(scope, receive, send):
            nonlocal downstream
            downstream = True

        async def receive():
            nonlocal received
            received += 1
            return {"type": "http.request", "body": b"a" * 32769, "more_body": True}

        async def send(message):
            sent.append(message)

        await RequestSizeMiddleware(app)(
            {
                "type": "http",
                "path": PATH,
                "state": {"request_id": "test-id"},
                "headers": [] if length is None else [(b"content-length", length)],
            },
            receive,
            send,
        )
        assert not downstream
        assert received == (0 if length == b"65537" else 2)
        assert sent[0]["status"] == 413

    asyncio.run(exercise())


def test_structural_validation_precedes_authentication(request_client):
    path = "/api/v1/_test/private"
    malformed = request_client.post(
        path, content=b"{", headers={"Content-Type": "application/json"}
    )
    assert_problem(malformed, status=400, code="BAD_REQUEST", instance=path)
    response = request_client.post(path, json={"unknown": 1})
    assert_problem(response, status=401, code="AUTHENTICATION_REQUIRED", instance=path)


def test_json_pointer_escapes_property_name(request_client):
    response = request_client.post(PATH, json={"practiceDurationMs": 1, "a/b~c": "secret"})
    assert response.json()["errors"][0]["field"] == "/a~1b~0c"


def test_test_routes_are_not_exposed(client):
    assert client.post(PATH, json={"practiceDurationMs": 1}).status_code == 404


def test_size_guard_replays_complete_chunked_body():
    async def exercise():
        messages = iter(
            [
                {"type": "http.request", "body": b"first", "more_body": True},
                {"type": "http.request", "body": b"second", "more_body": False},
                {"type": "http.disconnect"},
            ]
        )

        async def receive():
            return next(messages)

        async def send(message):
            pytest.fail("응답 생성은 하위 앱이 담당해야 합니다.")

        async def app(scope, replay, send):
            assert await replay() == {
                "type": "http.request",
                "body": b"firstsecond",
                "more_body": False,
            }
            assert await replay() == {"type": "http.disconnect"}

        await RequestSizeMiddleware(app)(
            {"type": "http", "path": PATH, "headers": [], "state": {"request_id": "test"}},
            receive,
            send,
        )

    asyncio.run(exercise())


def test_size_limit_counts_utf8_bytes_not_characters(request_client):
    body = ('{"practiceDurationMs":1,"text":"' + "가" * 22000 + '"}').encode()
    assert len(body.decode()) < MAX_BODY_BYTES < len(body)
    response = request_client.post(PATH, content=body, headers={"Content-Type": "application/json"})
    assert_problem(response, status=413, code="PAYLOAD_TOO_LARGE", instance=PATH)
