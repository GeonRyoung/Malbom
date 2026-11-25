"""Provision an institution and an email-bound therapist grant from an operator shell."""

import argparse
import getpass

from sqlalchemy import select

from app.core.auth import transaction
from app.core.institution import secret_digest
from app.core.schemas import normalize_email
from app.db.institution import Institution, TherapistGrant


def grant(db, name, code, email, manager):
    digest = secret_digest("institution", code)
    org = db.scalar(select(Institution).where(Institution.code_hash == digest))
    if org is None:
        org = Institution(name=name, code_hash=digest)
        db.add(org)
        db.flush()
    if org.name != name:
        raise ValueError("기관 코드가 다른 기관에 등록되어 있습니다.")
    db.merge(TherapistGrant(institution_id=org.id, email=normalize_email(email), manager=manager))
    return org.id


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--name", required=True)
    p.add_argument("--email", required=True)
    p.add_argument("--manager", action="store_true")
    args = p.parse_args()
    code = getpass.getpass("기관 코드: ").strip()
    if not 6 <= len(code) <= 80:
        p.error("기관 코드는 6~80자로 입력하세요.")
    with transaction() as db:
        print(grant(db, args.name, code, args.email, args.manager))
