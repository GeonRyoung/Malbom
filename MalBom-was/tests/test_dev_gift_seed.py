from types import SimpleNamespace

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.v1 import rewards
from app.db.engine import get_engine
from app.db.family import GiftBudget, GiftOption
from app.db.institution import Institution, Learner
from app.db.seed import BLOCK_GIFT_ID, seed_block_gift
from tests import test_auth

auth_env = test_auth.auth_env
password_hash = test_auth.password_hash


def test_block_gift_seed_is_idempotent_and_matches_requested_row(auth_env):
    engine = get_engine()
    assert seed_block_gift(engine) == {"gift_options": 1}
    assert seed_block_gift(engine) == {"gift_options": 0}
    with Session(engine) as db:
        gifts = db.scalars(select(GiftOption)).all()
    assert [(g.id, g.name, g.category, g.price, g.institution_id) for g in gifts] == [
        (BLOCK_GIFT_ID, "블록 세트", "블록·퍼즐", 15000, None)
    ]


def test_seeded_block_gift_follows_budget(auth_env):
    engine = get_engine()
    seed_block_gift(engine)
    with Session(engine) as db, db.begin():
        institution = Institution(name="개발 기관", code_hash="0" * 64)
        db.add(institution)
        db.flush()
        learner = Learner(
            institution_id=institution.id,
            guardian_id=auth_env,
            alias="아이",
            kind="child",
            share_results=False,
        )
        db.add(learner)
        db.flush()
        learner_id, guardian_id = learner.id, auth_env
        db.add(GiftBudget(learner_id=learner_id, max_amount=14999, default_stickers=10))
    request = SimpleNamespace(state=SimpleNamespace(auth_user_id=guardian_id))

    def listed():
        with Session(engine) as db:
            return rewards.options(learner_id, request, db)["items"]

    assert listed() == []
    with Session(engine) as db, db.begin():
        db.get(GiftBudget, learner_id).max_amount = 15000
    assert listed() == [
        {
            "giftId": BLOCK_GIFT_ID,
            "name": "블록 세트",
            "category": "블록·퍼즐",
            "price": 15000,
            "merchant": None,
            "currency": "KRW",
        }
    ]
