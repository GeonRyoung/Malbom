import json
from pathlib import Path

import pytest
from fastapi.routing import APIRoute, _iter_routes_with_context
from jsonschema import Draft202012Validator
from openapi_spec_validator import validate

from app.core.request_size import MAX_BODY_BYTES
from app.core.requests import ContractRoute
from app.main import create_app

ROOT = Path(__file__).resolve().parents[1]
SPEC = json.loads((ROOT / "contracts/openapi.draft.json").read_text(encoding="utf-8"))
CATALOG = json.loads((ROOT / "contracts/api-catalog.json").read_text(encoding="utf-8"))


def test_openapi_draft_is_valid():
    validate(SPEC)
    assert SPEC["x-contract-status"] == "draft"


def test_catalog_and_implemented_routes_agree():
    operations = CATALOG["operations"]
    assert len(operations) == 113
    assert len({item["operationId"] for item in operations}) == 113
    assert len({(item["method"], item["path"]) for item in operations}) == 113
    assert len({item["path"] for item in operations}) == 98
    assert sorted(item["number"] for item in operations) == list(range(1, 114))
    assert all(item["status"] in {"planned", "implemented"} for item in operations)
    assert all(item["priority"] in {"P0", "P1·필수", "P1"} for item in operations)

    expected = {
        (item["method"], item["path"], item["operationId"])
        for item in operations
        if item["status"] == "implemented"
    }
    # FastAPI 0.162는 include_router의 경로를 지연 계산한다.
    routes = [
        (route, context or route)
        for route, context in _iter_routes_with_context(create_app().routes)
        if isinstance(route, APIRoute)
    ]
    assert all(isinstance(original, ContractRoute) for original, _ in routes)
    assert {
        (method, route.path, route.operation_id) for _, route in routes for method in route.methods
    } == expected
    documented = {
        (method.upper(), path, operation["operationId"])
        for path, methods in SPEC["paths"].items()
        for method, operation in methods.items()
    }
    assert documented == expected


def validate_response(response):
    code = str(response.status_code)
    documented = SPEC["paths"]["/api/v1/health"]["get"]["responses"][code]
    for name, header in documented["headers"].items():
        Draft202012Validator(header["schema"]).validate(response.headers[name])
    schema = documented["content"][response.headers["content-type"]]["schema"]
    Draft202012Validator({**schema, "components": SPEC["components"]}).validate(response.json())


def test_ready_response_matches_contract(migrated_env, client):
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    validate_response(response)


@pytest.mark.parametrize("case", ["unready", "query", "body", "large"])
def test_health_errors_match_contract(client, case):
    path = "/api/v1/health"
    if case == "query":
        response = client.get(path + "?unknown=1")
    elif case == "body":
        response = client.request("GET", path, content=b"{}")
    elif case == "large":
        response = client.request("GET", path, content=b"a" * (MAX_BODY_BYTES + 1))
    else:
        response = client.get(path)
    assert response.status_code == {"unready": 503, "query": 422, "body": 400, "large": 413}[case]
    validate_response(response)
