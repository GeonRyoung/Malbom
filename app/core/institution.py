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
        "familyLearners": [learner_summary(l) for l in learners],
    }
