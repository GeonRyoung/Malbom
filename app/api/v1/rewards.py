from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Request
from pydantic import Field
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.api.v1.institutions import DB, MemberRoute
from app.api.v1.learning import KOREA, event_view, events
from app.core import auth
from app.core.institution import conflict, learner_access
from app.core.practice import not_found
from app.core.requests import RequestModel, ResourceId
from app.db.family import GiftBudget, GiftOption, GiftRequest, Notification, NotificationPreferences
from app.db.institution import Learner
from app.db.learning import LearnerEvent, LearningTask
from app.db.practice import PracticeSession

router = APIRouter(route_class=MemberRoute)
FAMILY = {"guardian", "device"}
DEFAULT_PREFS = {
    "feedback": True,
    "gift": True,
    "inactivity": False,
    "reminderTime": "19:00",
    "timezone": "Asia/Seoul",
}


def preferences(db, uid):
    row = db.get(NotificationPreferences, uid)
    return row.settings if row else dict(DEFAULT_PREFS)


def notify(db, learner, kind, source):
    if not learner.guardian_id or not preferences(db, learner.guardian_id).get(kind):
        return
    insert = pg_insert if db.bind.dialect.name == "postgresql" else sqlite_insert
    db.execute(
        insert(Notification)
        .values(user_id=learner.guardian_id, learner_id=learner.id, kind=kind, source=source)
        .on_conflict_do_nothing(index_elements=["user_id", "source"])
    )


def balance(db, id):
    return db.scalar(
        select(func.count())
        .select_from(LearnerEvent)
        .where(LearnerEvent.learner_id == id, LearnerEvent.kind == "sticker")
    )


def advance_board(db, learner):
    row = db.scalar(
        select(GiftRequest).where(
            GiftRequest.learner_id == learner.id, GiftRequest.status == "approved"
        )
    )
    if row and balance(db, learner.id) - row.starting_balance >= row.target:
        row.status = "purchase_pending"
        notify(db, learner, "gift", "earned:" + row.id)


@router.get("/learners/{id}/stickers", operation_id="getStickers")
def stickers(id: ResourceId, request: Request, db: DB):
    learner_access(db, id, request.state.auth_user_id, FAMILY)
    return {"earned": balance(db, id), "items": [event_view(e) for e in events(db, id, "sticker")]}


@router.get("/learners/{id}/sticker-board", operation_id="getStickerBoard")
def board(id: ResourceId, request: Request, db: DB):
    learner_access(db, id, request.state.auth_user_id, FAMILY)
    row = db.scalar(
        select(GiftRequest).where(
            GiftRequest.learner_id == id, GiftRequest.status.in_(["approved", "purchase_pending"])
        )
    )
    if not row:
        return {"activeGoal": None}
    earned = min(row.target, balance(db, id) - row.starting_balance)
    return {
        "activeGoal": row.gift_id,
        "boardId": row.id,
        "earned": earned,
        "required": row.target,
        "remaining": row.target - earned,
        "status": row.status,
    }


def gift_view(gift, parent):
    result = {"giftId": gift.id, "name": gift.name, "category": gift.category}
    if parent:
        result.update(price=gift.price, merchant=gift.merchant, currency="KRW")
    return result


@router.get("/learners/{id}/gift-options", operation_id="getGiftOptions")
def options(id: ResourceId, request: Request, db: DB, category: str | None = None):
    uid = request.state.auth_user_id
    learner = learner_access(db, id, uid, FAMILY)
    budget = db.get(GiftBudget, id)
    if not budget:
        return {"items": []}
    stmt = select(GiftOption).where(
        GiftOption.price <= budget.max_amount,
        GiftOption.institution_id.is_(None) | (GiftOption.institution_id == learner.institution_id),
    )
    if category:
        stmt = stmt.where(GiftOption.category == category)
    return {
        "items": [
            gift_view(g, uid == learner.guardian_id)
            for g in db.scalars(stmt.order_by(GiftOption.id))
        ]
    }


class Budget(RequestModel):
    currency: Literal["KRW"]
    max_amount: int = Field(ge=0, le=100000000)
    default_stickers: Literal[10, 20, 30]


@router.get("/learners/{id}/gift-budget", operation_id="getGiftBudget")
def get_budget(id: ResourceId, request: Request, db: DB):
    learner_access(db, id, request.state.auth_user_id, {"guardian"})
    b = db.get(GiftBudget, id)
    return {
        "currency": "KRW",
        "maxAmount": b.max_amount if b else None,
        "defaultStickers": b.default_stickers if b else 20,
    }


@router.put("/learners/{id}/gift-budget", operation_id="setGiftBudget")
def set_budget(id: ResourceId, body: Budget, request: Request, db: DB):
    learner_access(db, id, request.state.auth_user_id, {"guardian"}, lock=True)
    db.merge(
        GiftBudget(
            learner_id=id, max_amount=body.max_amount, default_stickers=body.default_stickers
        )
    )
    return body.model_dump(by_alias=True)


class GiftSelection(RequestModel):
    gift_id: ResourceId


@router.post("/learners/{id}/gift-requests", operation_id="requestGift", status_code=201)
def request_gift(id: ResourceId, body: GiftSelection, request: Request, db: DB):
    learner = learner_access(db, id, request.state.auth_user_id, {"device"}, lock=True)
    gift = db.get(GiftOption, body.gift_id)
    budget = db.get(GiftBudget, id)
    if (
        not gift
        or gift.institution_id not in (None, learner.institution_id)
        or not budget
        or gift.price > budget.max_amount
    ):
        raise not_found()
    waiting = db.scalar(
        select(GiftRequest).where(
            GiftRequest.learner_id == id,
            GiftRequest.status.in_(["pending", "approved", "purchase_pending"]),
        )
    )
    if waiting:
        if waiting.status == "pending" and waiting.gift_id == body.gift_id:
            return {"requestId": waiting.id, "status": waiting.status}
        raise conflict("GIFT_ACTIVE", "진행 중인 선물이 있습니다.")
    row = GiftRequest(learner_id=id, gift_id=gift.id)
    db.add(row)
    db.flush()
    notify(db, learner, "gift", "requested:" + row.id)
    return {"requestId": row.id, "status": row.status}


@router.get("/learners/{id}/gift-requests", operation_id="listGiftRequests")
def requests_list(id: ResourceId, request: Request, db: DB, status: str | None = None):
    uid = request.state.auth_user_id
    learner = learner_access(db, id, uid, FAMILY)
    stmt = select(GiftRequest, GiftOption).join(GiftOption).where(GiftRequest.learner_id == id)
    if status:
        stmt = stmt.where(GiftRequest.status == status)
    return {
        "items": [
            {
                **gift_view(g, uid == learner.guardian_id),
                "requestId": r.id,
                "status": r.status,
                "childMessage": r.child_message,
                "stickerTarget": r.target,
            }
            for r, g in db.execute(stmt.order_by(GiftRequest.created_at.desc()))
        ]
    }


class GiftDecision(RequestModel):
    decision: Literal["approve", "decline"]
    sticker_target: Literal[10, 20, 30] | None = None
    child_message: str | None = Field(default=None, max_length=300)


def owned_gift(db, id, uid):
    row = db.get(GiftRequest, id)
    if not row:
        raise not_found()
    learner = learner_access(db, row.learner_id, uid, {"guardian"}, lock=True)
    db.refresh(row)
    return row, learner


@router.post("/gift-requests/{giftRequest}/decision", operation_id="decideGift")
def decide(giftRequest: ResourceId, body: GiftDecision, request: Request, db: DB):
    row, learner = owned_gift(db, giftRequest, request.state.auth_user_id)
    if row.status != "pending":
        raise conflict("GIFT_ALREADY_DECIDED", "이미 처리된 요청입니다.")
    row.child_message = body.child_message
    row.status = "approved" if body.decision == "approve" else "declined"
    if row.status == "approved":
        budget = db.get(GiftBudget, learner.id)
        if not budget or db.get(GiftOption, row.gift_id).price > budget.max_amount:
            raise conflict("GIFT_OVER_BUDGET", "선물 예산을 확인하세요.")
        row.target = body.sticker_target or budget.default_stickers
        row.starting_balance = balance(db, learner.id)
    return {
        "requestId": row.id,
        "status": row.status,
        "boardId": row.id if row.status == "approved" else None,
    }


class Purchase(RequestModel):
    confirmation: Literal[True]


@router.post(
    "/gift-requests/{giftRequest}/purchase-records",
    operation_id="recordGiftPurchase",
    status_code=201,
)
def purchase(giftRequest: ResourceId, body: Purchase, request: Request, db: DB):
    row, learner = owned_gift(db, giftRequest, request.state.auth_user_id)
    if row.status not in ("purchase_pending", "purchased"):
        raise conflict("GIFT_NOT_EARNED", "스티커 목표를 확인하세요.")
    if row.status != "purchased":
        row.status = "purchased"
        row.purchased_at = auth.now()
        notify(db, learner, "gift", "purchase:" + row.id)
    return {
        "purchaseRecordId": row.id,
        "status": row.status,
        "purchasedAt": auth.timestamp(row.purchased_at),
    }


class Prefs(RequestModel):
    feedback: bool
    gift: bool
    inactivity: bool
    reminder_time: str = Field(default="19:00", pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
    timezone: Literal["Asia/Seoul"] = "Asia/Seoul"


@router.get("/me/notification-preferences", operation_id="getNotificationPreferences")
def get_preferences(request: Request, db: DB):
    return preferences(db, request.state.auth_user_id)


@router.put("/me/notification-preferences", operation_id="setNotificationPreferences")
def set_preferences(body: Prefs, request: Request, db: DB):
    data = body.model_dump(by_alias=True)
    db.merge(NotificationPreferences(user_id=request.state.auth_user_id, settings=data))
    return data


def record_reminder(db, uid):
    pref = preferences(db, uid)
    time = auth.now().astimezone(KOREA)
    if not pref.get("inactivity") or time.strftime("%H:%M") < pref["reminderTime"]:
        return
    learner = db.scalar(
        select(Learner).where(Learner.guardian_id == uid, Learner.status == "active")
    )
    if learner is None:
        return
    tasks = db.scalars(
        select(LearningTask).where(
            LearningTask.learner_id == learner.id,
            LearningTask.kind == "assignment",
            LearningTask.status == "assigned",
        )
    )
    if not any(t.config["dueDate"] >= time.date().isoformat() for t in tasks):
        return
    day_start = time.replace(hour=0, minute=0, second=0, microsecond=0)
    practiced = db.scalar(
        select(PracticeSession.id)
        .where(
            PracticeSession.user_id == learner.practice_user_id,
            PracticeSession.created_at >= day_start,
            PracticeSession.created_at < day_start + timedelta(days=1),
            PracticeSession.attempt_count > 0,
        )
        .limit(1)
    )
    if not practiced:
        notify(db, learner, "inactivity", "reminder:" + str(time.date()) + ":" + learner.id)


@router.get("/me/notifications", operation_id="listNotifications")
def notifications(request: Request, db: DB, unread: bool = False, type: str | None = None):
    uid = request.state.auth_user_id
    record_reminder(db, uid)
    stmt = select(Notification).where(Notification.user_id == uid)
    if unread:
        stmt = stmt.where(Notification.read_at.is_(None))
    if type:
        stmt = stmt.where(Notification.kind == type)
    rows = db.scalars(stmt.order_by(Notification.created_at.desc()))
    count = db.scalar(
        select(func.count())
        .select_from(Notification)
        .where(Notification.user_id == uid, Notification.read_at.is_(None))
    )
    return {
        "unreadCount": count,
        "items": [
            {
                "notificationId": r.id,
                "learnerId": r.learner_id,
                "type": r.kind,
                "createdAt": auth.timestamp(r.created_at),
                "readAt": auth.timestamp(r.read_at) if r.read_at else None,
            }
            for r in rows
        ],
    }


class Read(RequestModel):
    read: Literal[True]


@router.patch("/me/notifications/{notification}", operation_id="readNotification")
def read_notification(notification: ResourceId, body: Read, request: Request, db: DB):
    row = db.get(Notification, notification)
    if not row or row.user_id != request.state.auth_user_id:
        raise not_found()
    row.read_at = row.read_at or auth.now()
    return {"readAt": auth.timestamp(row.read_at)}
