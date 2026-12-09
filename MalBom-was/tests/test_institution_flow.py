"""Exercise the shared CI/dev scenario locally with only the internal AI transport substituted."""

import json
from contextlib import ExitStack
from datetime import datetime, timedelta
from email.message import Message
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator
from sqlalchemy import select

from app import analysis_worker
from app.api.v1 import learning
from app.core import auth
from app.db.analysis import AnalysisJob
from app.db.engine import get_engine
from app.db.institution import Learner
from app.db.learning import Explanation, LearnerEvent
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
                    "targets": [
                        {"contentId": CONTENT_ID},
                        {"customText": "새 모자를 써요"},
                        {"catalogKey": "bul"},
                        {"contentId": SECOND_CONTENT_ID},
                    ],
                    "targetPhones": [8],
                    "unit": "word",
                    "dueDate": scenario.today,
                    "repetitionsPerDay": 1,
                    "instruction": "두 문항",
                },
            )
            scenario.ids["assignment"] = multi["assignmentId"]
            task = next(
                t
                for t in scenario.d("getLearnerToday")["assignments"]
                if t["id"] == multi["assignmentId"]
            )
            assert [m["contentId"] for m in task["materials"]] == multi["contentIds"]
            assert [m["practiceText"] for m in task["materials"][1:3]] == ["새 모자를 써요", "불"]
            sid, _ = scenario.practice(
                {
                    "contentId": multi["contentIds"][1],
                    "contentRevision": 1,
                    "assignmentId": multi["assignmentId"],
                }
            )
            session = scenario.d("getPracticeSession")
            assert session["assignmentId"] == multi["assignmentId"]
            assert session["content"]["practiceText"] == "새 모자를 써요"
            scenario.d(
                "completeAssignment", {"sessionId": sid, "occurrenceId": "partial"}, expected=409
            )
            assert scenario.d("getStickers")["earned"] == 0
            scenario.ids["assignment"] = assigned
            scenario.rewards()
            # The same stored credits roll over for both actors at Seoul midnight.
            midnight = datetime.fromisoformat(scenario.today).replace(tzinfo=learning.KOREA)
            midnight += timedelta(days=1)
            with monkeypatch.context() as clock, auth.transaction() as db:
                learner = db.get(Learner, scenario.ids["id"])
                for instant, expected in [(midnight - timedelta(microseconds=1), 3), (midnight, 0)]:
                    clock.setattr(auth, "now", lambda current=instant: current)
                    for user in (learner.guardian_id, learner.practice_user_id):
                        request = SimpleNamespace(state=SimpleNamespace(auth_user_id=user))
                        assert learning.today(learner.id, request, db)["completedCount"] == expected
                # Older homework entries had no mode. They still count as one activity.
                day = midnight.date().isoformat()
                db.add(
                    LearnerEvent(
                        learner_id=learner.id, kind="sticker", data={"day": day, "delta": 1}
                    )
                )
                db.flush()
                progress = learning.today(learner.id, request, db)
                assert [a["mode"] for a in progress["activities"] if a["completed"]] == [
                    "assignment"
                ]
                db.rollback()
            scenario.feedback()
            scenario.reporting()
            # Reopen the old, unsent fallback through the same therapist API as the web page.
            with auth.transaction() as db:
                old = db.scalars(
                    select(Explanation).where(Explanation.status == "fixed_fallback")
                ).one()
                scenario.ids["explanation"] = old.id
                job = db.scalar(select(AnalysisJob).where(AnalysisJob.attempt_id == old.attempt_id))
                job.result = {
                    "assessment": {
                        **job.result["assessment"],
                        "displayText": "토끼",
                        "decisionReason": "insufficient_evidence",
                        "inputQuality": "unflagged",
                        "qualityFlags": [],
                        "observedPhoneIds": [16, 1],
                        "segments": [
                            {"segmentId": "s0", "operation": "match"},
                            {
                                "segmentId": "s1",
                                "operation": "substitution",
                                "targetPhoneId": 2,
                                "observedPhoneId": 1,
                                "confidence": 0.9,
                                "charStart": 1,
                                "charEnd": 2,
                                "practice": "이 부분을 [끼]로 다시 읽어 보세요.",
                            },
                        ],
                    }
                }
                revision = old.revision
            retry = {"revision": revision, "failedSentenceIds": ["s1"]}
            scenario.t(
                "regenerateExplanation", {**retry, "failedSentenceIds": ["s0"]}, expected=404
            )
            restored = scenario.t("regenerateExplanation", retry)
            assert restored["status"] == "draft" and restored["generationCount"] == 1
            sentence = restored["sentences"][0]
            assert sentence["id"] == "s1" and "‘끼’" in sentence["text"]
            assert sentence["verification"] == "observed_comparison"
            assert sentence["quotes"] == sentence["evidenceIds"] == []
            scenario.t("regenerateExplanation", retry, expected=412)
        catalog = json.loads(
            (Path(__file__).resolve().parents[1] / "contracts/api-catalog.json").read_text("utf8")
        )
        assert {
            entry["operationId"] for entry in catalog["operations"] if entry.get("issue") == 56
        } <= scenario.covered
