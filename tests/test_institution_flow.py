"""Exercise the shared CI/dev scenario locally with only the internal AI transport substituted."""

import json
from contextlib import ExitStack
from email.message import Message
from io import BytesIO
from pathlib import Path

from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator

from app import analysis_worker
from app.core import auth
from app.db.engine import get_engine
from app.db.seed import CONTENT_ID, SECOND_CONTENT_ID, seed_development
from app.main import create_app
from scripts import check_institution_http as smoke
from tests.test_auth import auth_env, password_hash  # noqa: F401


def test_all_institution_operations(auth_env, monkeypatch):  # noqa: F811
    root = Path(__file__).resolve().parents[1]
    spec = json.loads((root / "contracts/openapi.draft.json").read_text("utf8"))
    catalog = json.loads((root / "contracts/api-catalog.json").read_text("utf8"))
    institution_ops = {x["operationId"] for x in catalog["operations"] if x.get("issue") == 56}
    call = smoke.Actor.call
    records = {x["operationId"]: x for x in catalog["operations"]}

    def checked(actor, operation, *args, **kwargs):
        value = call(actor, operation, *args, **kwargs)
        if operation in institution_ops and 200 <= actor.status < 300 and actor.status != 204:
            entry = records[operation]
            op = spec["paths"][entry["path"]][entry["method"].lower()]
            response = op["responses"][str(actor.status)]
            schema = response["content"][actor.headers.get_content_type()]["schema"]
            Draft202012Validator({**schema, "components": spec["components"]}).validate(value)
        return value

    monkeypatch.setattr(smoke.Actor, "call", checked)
    seed_development(get_engine())
    # Rate enforcement has its own tests. CI and deployed HTTP checks use real limits.
    monkeypatch.setattr(auth, "rate_limit", lambda *args: None)

    def internal(url, body):
        if "evidence" in url:
            return {}
        return {"decision": "difficult_to_assess", "segments": [], "summary": "분석 참고"}

    monkeypatch.setattr(analysis_worker, "post", internal)
    with ExitStack() as stack:

        class Opener:
            def __init__(self, *_):
                self.client = stack.enter_context(TestClient(create_app()))

            def open(self, request, timeout):
                response = self.client.request(
                    request.method,
                    request.full_url,
                    headers=dict(request.header_items()),
                    content=request.data,
                )
                if response.status_code == 202 and request.full_url.endswith("/analysis-jobs"):
                    assert analysis_worker.run_once()
                out = BytesIO(response.content)
                out.status = response.status_code
                out.headers = Message()
                for k, v in response.headers.items():
                    out.headers[k] = v
                return out

        monkeypatch.setattr(smoke, "build_opener", Opener)
        with smoke.institution() as fixture:
            scenario = smoke.Scenario(fixture, "http://testserver")
            scenario.enroll()
            scenario.learning()
            assigned = scenario.ids["assignment"]
            multi = scenario.t(
                "createAssignment",
                {
                    "contentIds": [CONTENT_ID, SECOND_CONTENT_ID],
                    "targetPhones": [8],
                    "unit": "word",
                    "dueDate": scenario.today,
                    "repetitionsPerDay": 1,
                    "instruction": "두 문항",
                },
            )
            scenario.ids["assignment"] = multi["assignmentId"]
            sid, _ = scenario.practice(
                {
                    "contentId": CONTENT_ID,
                    "contentRevision": 1,
                    "assignmentId": multi["assignmentId"],
                }
            )
            scenario.d(
                "completeAssignment", {"sessionId": sid, "occurrenceId": "partial"}, expected=409
            )
            assert scenario.d("getStickers")["earned"] == 0
            scenario.ids["assignment"] = assigned
            scenario.rewards()
            scenario.feedback()
            scenario.reporting()
        catalog = json.loads(
            (Path(__file__).resolve().parents[1] / "contracts/api-catalog.json").read_text("utf8")
        )
        assert {
            entry["operationId"] for entry in catalog["operations"] if entry.get("issue") == 56
        } <= scenario.covered
