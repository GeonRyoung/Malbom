import hashlib
import hmac

from sqlalchemy import select

from app.core import auth
from app.core.errors import ProblemError
from app.core.practice import not_found
from app.db.institution import ConsentRecord, Institution, Learner, Membership

CONSENT_VERSION = "family-v1"
REQUIRED_CONSENTS = {"practiceStorage", "phoneObservationTransfer", "localMediaProcessing"}


def secret_digest(purpose, value):
    key = auth.auth_settings().csrf_secret_key.get_secret_value().encode()
    return hmac.new(key, f"{purpose}:{value}".encode(), hashlib.sha256).hexdigest()


def invitation_token(invite):
    return secret_digest("family-invite", f"{invite.id}:{invite.generation}")


def require_membership(db, org, user, *, manage=False):
    member = db.get(Membership, (org, user))
    if not member or (manage and not member.manager):
        raise not_found()
    return member


def latest_consent(db, learner):
    return db.scalar(
        select(ConsentRecord)
        .where(ConsentRecord.learner_id == learner.id)
        .order_by(ConsentRecord.revision.desc())
        .limit(1)
    )


def consent_valid(db, learner):
    record = latest_consent(db, learner)
    return bool(
        record
        and record.version == CONSENT_VERSION
        and record.guardian_id == learner.guardian_id
        and all(record.choices.get(k) for k in REQUIRED_CONSENTS)
    )


def learner_access(db, learner_id, user, roles, *, lock=False, shared=False):
    query = select(Learner).where(Learner.id == learner_id)
    learner = db.scalar(query.with_for_update() if lock else query)
    if learner is None:
        raise not_found()
    if "therapist" in roles and learner.therapist_id == user:
        require_membership(db, learner.institution_id, user)
        return learner
    if "guardian" in roles and learner.guardian_id == user:
        if shared and (not learner.share_results or not consent_valid(db, learner)):
            raise not_found()
        return learner
    if "device" in roles and learner.practice_user_id == user and learner.status == "active":
        if consent_valid(db, learner):
            return learner
    raise not_found()


def conflict(code, detail):
    return ProblemError(409, code, detail)


def learner_summary(learner):
    return {
        "learnerId": learner.id,
        "institutionId": learner.institution_id,
        "alias": learner.alias,
        "learnerType": learner.kind,
        "status": learner.status,
        "learningPlan": learner.plan,
        "shareResults": learner.share_results,
        "revision": learner.revision,
    }


def context(db, user_id):
    memberships = db.execute(
        select(Membership, Institution.name).join(Institution).where(Membership.user_id == user_id)
    )
    learners = db.scalars(select(Learner).where(Learner.guardian_id == user_id))
    return {
        "memberships": [
            {
                "institutionId": m.institution_id,
                "name": n,
                "role": "therapist",
                "canManage": m.manager,
            }
            for m, n in memberships
        ],
        "familyLearners": [learner_summary(learner) for learner in learners],
    }


DEVICE_OPERATIONS = {
    "getHealth",
    "resumeDeviceSession",
    "getCsrfToken",
    "logout",
    "listContentCategories",
    "getPracticeCatalog",
    "listContents",
    "getContent",
    "createPracticeSession",
    "getPracticeSession",
    "listPracticeSessions",
    "completePracticeSession",
    "abandonPracticeSession",
    "getPracticeAttempt",
    "getCoachCard",
    "listPracticeAttempts",
    "createAnalysisJob",
    "getAnalysisJob",
    "saveTherapistReviewAudio",
    "cancelAnalysisJob",
    "getLearnerToday",
    "listLearnerAssignments",
    "listLearnerAssessments",
    "completeAssessment",
    "completeAssignment",
    "getStickers",
    "getStickerBoard",
    "getGiftOptions",
    "requestGift",
    "listGiftRequests",
}


def check_device_session(db, record, operation):
    from app.db.device import DeviceBinding

    learner = db.scalar(select(Learner).where(Learner.practice_user_id == record.user_id))
    if learner is None:
        return
    binding = db.get(DeviceBinding, learner.id)
    if (
        not binding
        or binding.session_hash != record.token_hash
        or learner.status != "active"
        or not consent_valid(db, learner)
        or operation not in DEVICE_OPERATIONS
    ):
        raise ProblemError(403, "DEVICE_ACCESS_DENIED", "이 기기에서 사용할 수 없는 요청입니다.")
    return learner.id
