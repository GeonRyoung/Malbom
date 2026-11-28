"""개발용 샘플: python -m app.db.seed --development [--word-only | --block-gift]

명시적으로 실행할 때만 삽입하며 기존 행은 수정하거나 삭제하지 않는다.
"""

import argparse
from datetime import UTC, datetime

from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.engine import Engine

from app.api.v1.contents import CategoryOutput, ContentDetail
from app.db.content import Category, Content
from app.db.engine import get_engine
from app.db.family import GiftOption

CATEGORY_ID = "11111111-1111-4111-8111-111111111111"
SECOND_CATEGORY_ID = "22222222-2222-4222-8222-222222222222"
CONTENT_ID = "33333333-3333-4333-8333-333333333333"
SECOND_CONTENT_ID = "44444444-4444-4444-8444-444444444444"
BLOCK_GIFT_ID = "55555555-5555-4555-8555-555555555555"


def seed_development(engine: Engine, *, word_only: bool = False) -> dict[str, int]:
    insert = {"postgresql": pg_insert, "sqlite": sqlite_insert}[engine.dialect.name]
    now = datetime.now(UTC)
    categories = [
        dict(
            id=CATEGORY_ID,
            code="daily_words",
            name="일상 단어",
            description="개발용 단어 예제",
            sort_order=0,
        ),
        dict(
            id=SECOND_CATEGORY_ID,
            code="daily_sentences",
            name="일상 문장",
            description="개발용 문장 예제",
            sort_order=1,
        ),
    ]
    contents = [
        dict(
            id=CONTENT_ID,
            category_id=CATEGORY_ID,
            kind="word",
            title="나무",
            practice_text="나무",
            sort_order=0,
        ),
        dict(
            id=SECOND_CONTENT_ID,
            category_id=SECOND_CATEGORY_ID,
            kind="sentence",
            title="인사",
            practice_text="안녕하세요",
            sort_order=1,
        ),
    ]
    if word_only:
        contents = [content for content in contents if content["id"] == CONTENT_ID]
        categories = [category for category in categories if category["id"] == CATEGORY_ID]
    for category in categories:
        CategoryOutput.model_validate(category)
    for content in contents:
        content.update(
            revision=1,
            status="published",
            difficulty="beginner",
            pronunciation_text=None,
            summary="API 연동 확인용 샘플 콘텐츠입니다.",
            estimated_seconds=30,
            guide_steps=[
                {
                    "order": 1,
                    "instruction": "화면의 글을 확인하고 천천히 연습해 보세요.",
                    "image": None,
                }
            ],
            created_at=now,
            updated_at=now,
        )
        ContentDetail.model_validate(content)
    result = {}
    with engine.begin() as connection:
        for table, rows in [(Category.__table__, categories), (Content.__table__, contents)]:
            inserted = connection.execute(
                insert(table)
                .values(rows)
                .on_conflict_do_nothing(index_elements=["id"])
                .returning(table.c.id)
            )
            result[table.name] = len(inserted.scalars().all())
    return result


def seed_block_gift(engine: Engine) -> dict[str, int]:
    """Add the one gift candidate the web sticker board can draw (a block set, 15,000 KRW).

    The row belongs to no institution, so every dev learner whose budget allows it sees it.
    """
    insert = {"postgresql": pg_insert, "sqlite": sqlite_insert}[engine.dialect.name]
    row = dict(
        id=BLOCK_GIFT_ID,
        name="블록 세트",
        category="블록·퍼즐",
        price=15000,
        institution_id=None,
        merchant=None,
    )
    with engine.begin() as connection:
        inserted = connection.execute(
            insert(GiftOption.__table__)
            .values([row])
            .on_conflict_do_nothing(index_elements=["id"])
            .returning(GiftOption.__table__.c.id)
        )
        return {GiftOption.__tablename__: len(inserted.scalars().all())}


def main() -> None:
    parser = argparse.ArgumentParser(description="개발 DB에 샘플 콘텐츠만 추가합니다.")
    parser.add_argument(
        "--development",
        action="store_true",
        required=True,
        help="DATABASE_URL이 개발/테스트 DB인지 확인한 뒤 사용",
    )
    parser.add_argument(
        "--word-only", action="store_true", help="단어 샘플 나무 한 개만 추가합니다."
    )
    parser.add_argument(
        "--block-gift",
        action="store_true",
        help="콘텐츠 대신 선물 후보 블록 세트(15000원) 한 개만 추가합니다.",
    )
    args = parser.parse_args()
    if args.block_gift:
        print(seed_block_gift(get_engine()))
    else:
        print(seed_development(get_engine(), word_only=args.word_only))


if __name__ == "__main__":
    main()
