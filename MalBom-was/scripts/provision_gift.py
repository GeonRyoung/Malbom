"""Register a family-visible reward for one institution from the operator shell."""

import argparse

from sqlalchemy import select

from app.core.auth import transaction
from app.db.family import GiftOption
from app.db.institution import Institution


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--institution", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--category", required=True)
    parser.add_argument("--price-krw", required=True, type=int)
    parser.add_argument("--merchant")
    args = parser.parse_args()
    if (
        not 0 <= args.price_krw <= 100000000
        or not 1 <= len(args.name.strip()) <= 100
        or not 1 <= len(args.category.strip()) <= 40
        or len(args.merchant or "") > 100
    ):
        parser.error("선물 이름, 분류, 가격, 판매처를 확인하세요.")
    with transaction() as db:
        institution = db.scalar(
            select(Institution).where(Institution.id == args.institution).with_for_update()
        )
        if not institution:
            parser.error("기관을 찾을 수 없습니다.")
        gift = db.scalar(
            select(GiftOption).where(
                GiftOption.institution_id == institution.id,
                GiftOption.name == args.name,
                GiftOption.category == args.category,
            )
        )
        if gift is None:
            gift = GiftOption(institution_id=institution.id, name=args.name, category=args.category)
            db.add(gift)
        gift.price, gift.merchant = args.price_krw, args.merchant
        db.flush()
        print(gift.id)


if __name__ == "__main__":
    main()
