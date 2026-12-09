"""Exercise #56 through Nginx with a temporary institution and isolated family.

Run inside the API container via stdin. A shared database is accepted only in
the explicit dev deployment. The review fixture never enters the RAG corpus.
"""

import base64
import json
import os
import re
import time
from contextlib import contextmanager
from datetime import timedelta
from http.cookiejar import CookieJar
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPCookieProcessor, Request, build_opener, urlopen
from uuid import uuid4

from sqlalchemy import delete, select

from app.api.v1.coach import router as coach_router
from app.api.v1.learning import KOREA
from app.core import auth
from app.core.config import get_settings
from app.core.institution import invitation_token, secret_digest
from app.core.passwords import hasher
from app.db.analysis import AnalysisJob
from app.db.auth import AuthSession, User
from app.db.content import Content
from app.db.device import DeviceBinding
from app.db.engine import get_engine
from app.db.family import GiftOption, ReportExport, Subscription
from app.db.institution import Institution, Invitation, Learner, Membership, TherapistGrant
from app.db.learning import LearnerEvent
from app.db.seed import CONTENT_ID
from app.main import create_app


def identifier():
    return str(uuid4())


@contextmanager
def institution():
    org, staff, family, gift = (identifier() for _ in range(4))
    code, password = identifier(), identifier()
    email = f"qa-{staff}@example.com"
    parent = f"qa-{family}@example.com"
    with auth.transaction() as db:
        db.add(
            Institution(id=org, name="자동 검증 기관", code_hash=secret_digest("institution", code))
        )
        hashed = hasher.hash(password)
        for uid, address in ((staff, email), (family, parent)):
            db.add(
                User(
                    id=uid,
                    email=address,
                    email_verified=True,
                    display_name="합성 테스트",
                    password_hash=hashed,
                )
            )
        db.flush()
        db.add(TherapistGrant(institution_id=org, email=email, manager=True))
        db.add(
            GiftOption(id=gift, institution_id=org, name="가족 산책", category="activity", price=0)
        )
        content = db.get(Content, CONTENT_ID)
        if not content or content.status != "published":
            raise RuntimeError("Published development sample 나무 is required")
        revision = content.revision
    try:
        yield dict(
            org=org,
            code=code,
            email=email,
            parent=parent,
            password=password,
            gift=gift,
            content_revision=revision,
        )
    finally:
        with auth.transaction() as db:
            learners = list(db.scalars(select(Learner).where(Learner.institution_id == org)))
            users = [staff, family] + [
                learner.practice_user_id for learner in learners if learner.practice_user_id
            ]
            db.execute(delete(Learner).where(Learner.institution_id == org))
            for model in (ReportExport, Subscription, Membership, TherapistGrant, GiftOption):
                db.execute(delete(model).where(model.institution_id == org))
            db.execute(delete(Institution).where(Institution.id == org))
            db.execute(delete(User).where(User.id.in_(users)))


def routes():
    return {
        op["operationId"]: (verb.upper(), path)
        for path, methods in create_app().openapi()["paths"].items()
        for verb, op in methods.items()
    }


class Actor:
    def __init__(self, case):
        self.case = case
        self.client = build_opener(HTTPCookieProcessor(CookieJar()))
        self.csrf = None
        self.headers = {}
        self.call("getCsrfToken")

    def call(self, operation, body=None, *, query=None, expected=None, headers=None):
        method, template = self.case.routes[operation]
        path = template.format(**self.case.ids)
        if query:
            path += "?" + urlencode(query)
        hdr = {"Origin": "http://localhost:5173", **(headers or {})}
        if self.csrf:
            hdr["X-CSRF-Token"] = self.csrf
        if body is not None:
            hdr["Content-Type"] = "application/json"
        if method != "GET":
            hdr.setdefault("Idempotency-Key", identifier())
        req = Request(
            self.case.base + path,
            method=method,
            headers=hdr,
            data=None if body is None else json.dumps(body).encode(),
        )
        for retry in range(2):
            try:
                response = self.client.open(req, timeout=15)
            except HTTPError as error:
                response = error
            with response:
                status = response.status
                data = response.read()
                self.headers = response.headers
            if status != 429 or retry or expected == 429:
                break
            time.sleep(min(61, max(1, int(self.headers.get("Retry-After", "60")))))
        if (
            expected is None
            and not 200 <= status < 300
            or expected is not None
            and status != expected
        ):
            error = json.loads(data).get("code") if data.startswith(b"{") else "non-JSON"
            raise RuntimeError(f"{operation}: HTTP {status}, {error}")
        self.status = status
        if 200 <= status < 300:
            self.case.covered.add(operation)
        if self.headers.get_content_type() == "text/csv":
            return data.decode("utf-8-sig")
        if self.headers.get_content_type() == "audio/wav":
            return data
        result = json.loads(data) if data else {}
        self.csrf = result.get("csrfToken", self.csrf)
        return result


class Scenario:
    def __init__(self, fixture, base):
        self.base, self.fixture = base, fixture
        self.routes = routes()
        self.covered = set()
        self.ids = {"org": fixture["org"]}
        self.therapist, self.parent, self.device = (Actor(self) for _ in range(3))
        self.t, self.p, self.d = self.therapist.call, self.parent.call, self.device.call
        self.today = auth.now().astimezone(KOREA).date().isoformat()

    def enroll(self, mailpit=False):
        f, ids = self.fixture, self.ids
        for call, email in ((self.t, f["email"]), (self.p, f["parent"])):
            call("login", {"email": email, "password": f["password"]})
        join = {"institutionCode": f["code"], "requestedRole": "therapist"}
        self.p("joinInstitution", join, expected=404)
        assert self.t("joinInstitution", join)["canManage"]
        self.t("getInstitutionContext")
        invite = {
            "learnerType": "child",
            "alias": "검증 이용자",
            "guardianEmail": f["parent"],
            "shareResults": True,
        }
        ids["invite"] = self.t("inviteFamily", invite)["invitationId"]
        self.t("cancelFamilyInvitation")
        key = {"Idempotency-Key": identifier()}
        row = self.t("inviteFamily", invite, headers=key)
        assert self.t("inviteFamily", invite, headers=key)["invitationId"] == row["invitationId"]
        self.t("inviteFamily", {**invite, "alias": "별도 요청"}, headers=key, expected=409)
        ids.update(id=row["learnerId"], invite=row["invitationId"])
        self.t("listFamilyInvitations")
        self.t("resendFamilyInvitation")
        with auth.transaction() as db:
            token = invitation_token(db.get(Invitation, ids["invite"]))
        if mailpit:
            # Confirm delivery of the current generation to the fixture's private inbox.
            for _ in range(45):
                url = "http://mailpit:8025/api/v1/search?" + urlencode(
                    {"query": "to:" + f["parent"]}
                )
                with urlopen(url, timeout=5) as reply:
                    messages = json.load(reply)["messages"]
                found = False
                for mail in messages:
                    with urlopen(
                        "http://mailpit:8025/api/v1/message/" + mail["ID"], timeout=5
                    ) as reply:
                        found |= token in json.load(reply).get("Text", "")
                if found:
                    break
                time.sleep(1)
            else:
                raise RuntimeError("The latest invitation did not arrive at Mailpit")
        self.device.call("previewFamilyInvitation", {"token": token})
        self.t("acceptFamilyInvitation", {"token": token}, expected=404)
        self.p("acceptFamilyInvitation", {"token": token})
        self.p("getLearnerConsent")
        choices = [
            {"kind": k, "accepted": True}
            for k in ("practiceStorage", "phoneObservationTransfer", "localMediaProcessing")
        ]
        assert (
            self.p("setLearnerConsent", {"policyVersion": "family-v1", "choices": choices})[
                "revision"
            ]
            == 1
        )
        pair = self.d("issueDevicePairing", {"deviceName": "합성 태블릿"})
        assert re.fullmatch(r"[0-9]{6}", pair["code"])
        ids["pairing"] = pair["pairingId"]
        self.d("getDevicePairing")
        self.p("approveDevicePairing", {"code": pair["code"], "learnerId": ids["id"]})
        self.d("exchangeDevicePairing")
        # Age only this fixture's short session, as after an idle overnight interval.
        with auth.transaction() as db:
            binding = db.get(DeviceBinding, ids["id"])
            session = db.get(AuthSession, binding.session_hash)
            session.expires_at = session.absolute_expires_at = auth.now() - timedelta(days=1)
        assert self.p("getLearnerDevice")["device"]
        assert not self.d("getCsrfToken")["authenticated"]
        assert self.d("resumeDeviceSession")["learnerId"] == ids["id"]
        assert self.d("resumeDeviceSession")["learnerId"] == ids["id"]

        assert self.p("getLearnerDevice")["device"]
        self.d("getInstitutionContext", expected=403)

    def practice(self, target, check_channels=False, review_audio=False):
        ids = self.ids
        session = self.d("createPracticeSession", target)
        ids["sessionId"] = session["id"]
        signals = {
            "modelVersion": "olkavs-g2pk2-epoch7-v1",
            "practiceDurationMs": 1400,
            "utteranceDurationMs": 700,
            "observations": [],
        }
        if review_audio:
            signals["observations"] = [
                {"phoneId": 2, "startMs": 250, "endMs": 450, "confidence": 0.9}
            ]
        if check_channels:
            signals.update(
                qualitySignals={"captureVersion": "local-quality-v1", "flags": ["audio_clipped"]},
                channelObservations={
                    "sound": {"modelVersion": "fixture-sound-v1", "observations": []}
                },
            )
        ids["jobId"] = self.d("createAnalysisJob", signals)["jobId"]
        for _ in range(55):
            job = self.d("getAnalysisJob")
            if job["status"] not in ("queued", "processing"):
                break
            time.sleep(1)
        assert job["status"] == "succeeded", job["status"]
        if review_audio:
            assert job["reviewAudioAllowed"]
            ids["attemptId"] = job["attemptId"]
            pcm = bytes(2 * 14400 * signals["utteranceDurationMs"] // 1000)
            self.d("saveTherapistReviewAudio", {"pcmBase64": base64.b64encode(pcm).decode()})
        if "assessmentId" in target:
            assert "assessment" not in job
            assert job["analysisSummary"]["feedbackCards"][0]["message"] == "응답을 기록했어요."
        if check_channels:
            data = job["assessment"]
            assert data["decision"] == "difficult_to_assess" and data["qualityFlags"] == [
                "audio_clipped"
            ]
            assert (
                data["lipDecision"] is None
                and data["soundDecision"]["decision"] == "difficult_to_assess"
            )
        self.d("getPracticeSession")
        self.d("completePracticeSession", headers={"If-Match": self.device.headers["ETag"]})
        return session["id"], job["attemptId"]

    def learning(self):
        ids = self.ids
        target = {"contentId": CONTENT_ID, "contentRevision": self.fixture["content_revision"]}
        self.d("createPracticeSession", {**target, "practiceMode": "retry"}, expected=409)
        self.d("createPracticeSession", {**target, "practiceMode": "assignment"}, expected=422)
        self.t("listInstitutionLearners")
        current = self.t("getLearner")
        self.t(
            "updateLearningPlan",
            {"revision": current["revision"], "establishedPhones": [8], "nextGoal": "나무 연습"},
        )
        self.t("getLearningPlanHistory")
        ids["assessment"] = self.t("assignAssessment", {"kind": "initial"})["id"]
        self.t("cancelAssessment")
        task = self.t("assignAssessment", {"kind": "initial"})
        ids["assessment"] = task["id"]
        self.d("listLearnerAssessments")
        completed = [
            self.practice({"catalogKey": key, "assessmentId": task["id"]})[0]
            for key in task["catalogKeys"]
        ]
        self.d("completeAssessment", {"sessionIds": completed})
        task = self.t(
            "createAssignment",
            {
                "contentIds": [CONTENT_ID],
                "targetPhones": [8],
                "unit": "word",
                "dueDate": self.today,
                "repetitionsPerDay": 2,
                "instruction": "나무",
            },
        )
        ids["assignment"] = task["assignmentId"]
        self.t("updateAssignment", {"revision": task["revision"], "instruction": "나무 연습"})
        self.d("getLearnerToday")
        self.d("listLearnerAssignments")

    def rewards(self):
        ids = self.ids
        self.p("getGiftBudget")
        self.p("setGiftBudget", {"currency": "KRW", "maxAmount": 100, "defaultStickers": 10})
        gifts = self.d("getGiftOptions")["items"]
        assert any(g["giftId"] == self.fixture["gift"] for g in gifts) and all(
            "price" not in g for g in gifts
        )
        choice = {"giftId": self.fixture["gift"]}
        ids["giftRequest"] = self.d("requestGift", choice)["requestId"]
        self.p("decideGift", {"decision": "decline"})
        ids["giftRequest"] = self.d("requestGift", choice)["requestId"]
        self.p("decideGift", {"decision": "approve"})
        self.p("listGiftRequests")
        self.p("recordGiftPurchase", {"confirmation": True}, expected=409)
        # A board spans multiple days. Seed seven historical credits on this private fixture.
        with auth.transaction() as db:
            for n in range(1, 8):
                past = auth.now() - timedelta(days=n)
                db.add(
                    LearnerEvent(
                        learner_id=ids["id"],
                        kind="sticker",
                        created_at=past,
                        data={
                            "mode": "self",
                            "day": past.astimezone(KOREA).date().isoformat(),
                            "delta": 1,
                        },
                    )
                )
        for i in range(2):
            sid, attempt = self.practice(
                {
                    "contentId": CONTENT_ID,
                    "contentRevision": self.fixture["content_revision"],
                    "assignmentId": ids["assignment"],
                },
                check_channels=i == 0,
            )
            body = {"sessionId": sid, "occurrenceId": f"day-{i}"}
            award = self.d("completeAssignment", body)
            assert award["stickerDelta"] == int(i == 1)
            assert self.d("completeAssignment", body) == award
            if i == 0:
                assert self.d("getLearnerToday")["completedCount"] == 0
                ids["attempt"] = attempt
        assert self.d("getLearnerToday")["completedCount"] == 1
        for mode in ("retry", "self", "self"):
            sid, _ = self.practice(
                {
                    "contentId": CONTENT_ID,
                    "contentRevision": self.fixture["content_revision"],
                    "practiceMode": mode,
                }
            )
            self.d("getPracticeSession")
            self.d("completePracticeSession", headers={"If-Match": self.device.headers["ETag"]})
        today = self.d("getLearnerToday")
        assert today["completedCount"] == today["totalCount"] == today["stickersToday"] == 3
        assert all(a["completed"] for a in today["activities"])
        assert self.p("getLearnerToday") == today
        assert self.d("getStickerBoard")["status"] == "purchase_pending"
        assert self.d("getStickers")["earned"] == 10
        self.p("recordGiftPurchase", {"confirmation": True})

    def feedback(self):
        ids = self.ids
        self.p("listLearnerResults")
        result = self.t("getLearnerResult")
        generate = {"assessmentRevision": result["assessment"]["contentRevision"]}
        fallback = self.t("createExplanation", generate)
        assert fallback["status"] == "fixed_fallback"
        # Attach two synthetic evidence sentences solely to a different QA-owned attempt,
        # so return/regenerate/approve can be exercised even with an empty released corpus.
        attempts = self.t("listLearnerResults")["items"]
        ids["attempt"] = next(a["attemptId"] for a in attempts if a["attemptId"] != ids["attempt"])
        with auth.transaction() as db:
            job = db.scalar(select(AnalysisJob).where(AnalysisJob.attempt_id == ids["attempt"]))
            base = job.result["assessment"]
            job.result = {
                **job.result,
                "assessment": {
                    **base,
                    "decisionReason": "comparison_available",
                    "observedPhoneIds": [8, 8],
                    "inputQuality": "unflagged",
                    "qualityFlags": [],
                    "evidence": [
                        {
                            "chunk_id": "qa-only",
                            "source_id": "qa-only",
                            "display_policy": "paraphrase_only",
                            "text": "합성 검증 근거",
                        }
                    ],
                    "segments": [
                        {
                            "segmentId": sid,
                            "message": "합성 검증 문장",
                            "operation": "substitution",
                            "targetPhoneId": 3,
                            "observedPhoneId": 8,
                            "evidenceIds": ["qa-only"],
                        }
                        for sid in ("a", "b")
                    ],
                },
            }
            generate = {"assessmentRevision": base["contentRevision"]}
        draft = self.t("createExplanation", generate)
        ids["explanation"] = draft["explanationId"]
        self.t("getExplanation")
        returned = self.t(
            "reviewExplanation",
            {"revision": draft["revision"], "decision": "return", "sentenceIds": ["a"]},
        )
        revised = self.t(
            "regenerateExplanation", {"revision": returned["revision"], "failedSentenceIds": ["a"]}
        )
        texts = {x["id"]: x["text"] for x in revised["sentences"]}
        original = {x["id"]: x["text"] for x in draft["sentences"]}
        assert texts["a"] != original["a"] and texts["b"] == original["b"]
        fb = self.t(
            "createLearnerFeedback",
            {"attemptId": ids["attempt"], "explanationId": ids["explanation"], "body": "연습 안내"},
        )
        ids["feedback"] = fb["feedbackId"]
        fb = self.t("editLearnerFeedback", {"revision": fb["revision"], "body": "오늘의 연습 안내"})
        self.t("publishLearnerFeedback", {"revision": fb["revision"]}, expected=409)
        self.t(
            "reviewExplanation",
            {"revision": revised["revision"], "decision": "approve", "sentenceIds": ["a", "b"]},
        )
        self.t("publishLearnerFeedback", {"revision": fb["revision"]})
        assert self.p("listLearnerFeedback")["items"][0]["status"] == "published"
        self.p("replyToFeedback", {"body": "확인했어요"})
        prefs = self.p("getNotificationPreferences")
        self.p("setNotificationPreferences", prefs)
        ids["notification"] = self.p("listNotifications")["items"][0]["notificationId"]
        self.p("readNotification", {"read": True})

    def therapist_review(self):
        choices = self.p("getLearnerConsent")["choices"]
        self.p(
            "setLearnerConsent",
            {
                "policyVersion": "family-v1",
                "choices": [
                    {"kind": k, "accepted": v}
                    for k, v in {**choices, "therapistAudioReview": True}.items()
                ],
            },
        )
        _, reviewed = self.practice(
            {
                "contentId": CONTENT_ID,
                "contentRevision": self.fixture["content_revision"],
                "practiceMode": "self",
            },
            review_audio=True,
        )
        reviewed_item = next(
            r for r in self.t("listCoachReviews")["items"] if r["slice"]["resultId"] == reviewed
        )
        self.ids["ref"] = next(
            p["ref"] for p in reviewed_item["phoneCandidates"] if p.get("audioUrl")
        )
        assert self.t("getTherapistPhoneAudio").startswith(b"RIFF")
        self.t("setTherapistPhoneDecision", {"decision": "hold"})

    def coach(self):
        item = next(row for row in self.t("listCoachReviews")["items"] if row["recipients"])
        fields = ("resultId", "revision", "syllableRef")
        scope = {key: item["slice"][key] for key in fields}
        self.ids.update(sessionId=item["sessionId"], attemptId=scope["resultId"])
        assert self.d("getCoachCard")["utteranceId"] == scope["resultId"]
        self.t(
            "publishCoachShare",
            {**scope, "recipientRef": item["recipients"][0]["ref"], "evidenceRefs": []},
        )
        (grant,) = self.p("listCoachGrants")["items"]
        self.ids["grantRef"] = grant["grantRef"]
        shared = {key: grant["slice"][key] for key in fields}
        assert self.p("getCoachDetail", shared)["status"] == "card_only"
        assert (
            self.p("chatCoachGrant", {**shared, "question": "어떤 차이인가요?"})["status"]
            == "card_only"
        )
        self.t("revokeCoachGrant", shared)
        assert self.p("listCoachGrants")["items"] == []

    def reporting(self):
        ids = self.ids
        month = self.today[:7]
        period = {"from": self.today, "to": self.today}
        self.t("getInstitutionDashboard")
        self.p("getInstitutionStatistics", query=period, expected=404)
        assert self.t("getInstitutionStatistics", query=period)["completedOccurrences"] == 2
        assert self.p("getLearnerStatistics", query=period)["initialAssessments"] == 1
        self.t("monthlyInstitutionReport", query={"month": month})
        ids["export"] = self.t("createReportExport", {"month": month, "format": "csv"})["exportId"]
        self.t("getReportExport")
        report = self.t("downloadReportExport")
        assert "이용자 1" in report and "검증 이용자" not in report
        sub = self.t("getInstitutionSubscription")
        self.t("requestSubscriptionChange", {"revision": sub["revision"], "requestedPlan": "pilot"})
        self.p("revokeLearnerDevice")
        self.d("getLearnerToday", expected=401)
        self.d("getCsrfToken")
        self.d("resumeDeviceSession", expected=404)
        rev = self.t("getLearner")["revision"]
        self.t("setLearnerLifecycle", {"revision": rev, "status": "archived"})
        deletion = {"scope": "all", "confirmation": True}
        assert self.p("requestFamilyDeletion", deletion)["status"] == "pending_review"
        assert self.t("requestInstitutionDeletion", deletion)["status"] == "pending_review"


def main():
    engine = get_engine()
    profile = os.environ.get("INSTITUTION_SMOKE_PROFILE")
    ci = profile == "ci" and engine.url.database == "malbom_regression"
    dev = (
        profile == "dev"
        and engine.url.database == "malbom"
        and os.getenv("DEV_TEST_NOTICES") == "true"
    )
    if engine.url.host != "db" or not (ci or dev):
        raise SystemExit("Requires disposable regression stack or explicitly marked dev deployment")
    with institution() as fixture:
        scenario = Scenario(fixture, "http://nginx")
        scenario.enroll(mailpit=ci)
        scenario.learning()
        scenario.rewards()
        scenario.feedback()
        coach_enabled = get_settings().coach_enabled
        review_enabled = get_settings().therapist_review_enabled
        if ci and not coach_enabled:
            raise RuntimeError("Regression stack requires the coach routes")
        if review_enabled:
            scenario.therapist_review()
        if coach_enabled:
            scenario.coach()
        pronunciation = scenario.p("searchPublicReference", {"question": "무지개는 어떻게 읽어요?"})
        assert pronunciation["status"] == "answer" and "[무지개]" in pronunciation["message"]
        if os.environ.get("MALBOM_PUBLIC_REFERENCE_PILOT") == "1":
            reference = scenario.p("searchPublicReference", {"question": "표준 발음법 제18항"})
            assert reference["hits"][0]["citation"]["doc_id"] == "KORNORMS-PRON-18"
        scenario.reporting()
        expected = {
            op["operationId"]
            for methods in create_app().openapi()["paths"].values()
            for op in methods.values()
            if op.get("x-institution-api")
        }
        audio_ops = {"getTherapistPhoneAudio", "setTherapistPhoneDecision"}
        if not coach_enabled:
            expected -= (
                {route.operation_id for route in coach_router.routes}
                - audio_ops
                - {"listCoachReviews"}
            )
        if not review_enabled:
            expected -= audio_ops
        if not (review_enabled or coach_enabled):
            expected.discard("listCoachReviews")
        n = 66 + 6 * coach_enabled + (coach_enabled or review_enabled) + 2 * review_enabled
        if len(expected) != n or expected - scenario.covered:
            raise RuntimeError(
                "Incomplete institution API coverage: " + str(sorted(expected - scenario.covered))
            )
    print(
        json.dumps(
            {
                "operations": sorted(scenario.covered),
                "institutionOperations": len(expected),
                "cleanedUp": True,
                "profile": profile,
            }
        )
    )


if __name__ == "__main__":
    main()
