from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def assert_problem(response, *, status: int, code: str, instance: str) -> dict:
    assert response.status_code == status
    assert response.headers["content-type"] == "application/problem+json"
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    assert body["type"] == "about:blank"
    assert body["status"] == status
    assert body["code"] == code
    assert body["instance"] == instance
    assert body["requestId"] == response.headers["x-request-id"]
    assert body["errors"] == [] or status == 422
    assert body["resourceId"] is None
    return body


def test_unknown_route_returns_problem(client: TestClient) -> None:
    response = client.get("/api/v1/unknown")

    assert_problem(response, status=404, code="NOT_FOUND", instance="/api/v1/unknown")


def test_unsupported_method_returns_problem_with_allow(client: TestClient) -> None:
    response = client.post("/api/v1/health")

    assert_problem(response, status=405, code="METHOD_NOT_ALLOWED", instance="/api/v1/health")
    assert response.headers["allow"] == "GET"


def test_query_string_is_excluded_from_instance(client: TestClient) -> None:
    response = client.get("/api/v1/unknown?token=secret")

    body = assert_problem(response, status=404, code="NOT_FOUND", instance="/api/v1/unknown")
    assert "secret" not in str(body)


def test_generated_docs_are_not_exposed(client: TestClient) -> None:
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404


def test_client_request_id_is_ignored(client: TestClient) -> None:
    response = client.get("/api/v1/unknown", headers={"X-Request-ID": "client-value"})

    assert response.headers["x-request-id"] != "client-value"


def _app_with_test_routes() -> FastAPI:
    app = create_app()

    @app.get("/api/v1/_test/boom")
    def boom() -> None:
        raise RuntimeError("internal-detail-must-not-leak")

    @app.get("/api/v1/_test/items/{item_id}")
    def item(item_id: int) -> dict[str, int]:
        return {"id": item_id}

    return app


def test_unhandled_exception_returns_safe_problem() -> None:
    client = TestClient(_app_with_test_routes())

    response = client.get("/api/v1/_test/boom")

    assert_problem(response, status=500, code="INTERNAL_ERROR", instance="/api/v1/_test/boom")
    assert "internal-detail-must-not-leak" not in response.text


def test_validation_error_uses_problem_without_echoing_input() -> None:
    client = TestClient(_app_with_test_routes())

    response = client.get("/api/v1/_test/items/secret-input")

    body = assert_problem(
        response, status=422, code="VALIDATION_ERROR", instance="/api/v1/_test/items/secret-input"
    )
    assert body["errors"] == [
        {"location": "path", "field": "/item_id", "reason": "입력값을 확인해 주세요."}
    ]


def test_allowed_origins_are_parsed_from_comma_separated_value() -> None:
    settings = Settings(
        database_url="sqlite://",
        csrf_secret_key="test-only-secret-value-with-32-characters",
        allowed_origins="http://localhost:5173, https://malbom.example ",
    )

    assert settings.allowed_origins == ["http://localhost:5173", "https://malbom.example"]
    assert settings.cookie_secure is True
