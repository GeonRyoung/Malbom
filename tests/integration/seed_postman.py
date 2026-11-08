"""Disposable ownership fixture. Completion is tested through real attempt APIs."""

import json
import sys
from datetime import timedelta
from uuid import uuid4

sys.path.insert(0, "/app")

from sqlalchemy.orm import Session  # noqa: E402

from app.api.v1.practice import ContentSnapshot  # noqa: E402
from app.core.auth import now  # noqa: E402
from app.core.passwords import hasher  # noqa: E402
from app.db.auth import User  # noqa: E402
from app.db.content import Content  # noqa: E402
from app.db.engine import get_engine  # noqa: E402
from app.db.practice import PracticeSession  # noqa: E402
from app.db.seed import CONTENT_ID, seed_development  # noqa: E402


def main():
    engine = get_engine()
    if engine.url.host != "db" or engine.url.database != "malbom_regression":
        raise SystemExit("Only the disposable regression Compose database is allowed")
    seed_development(engine)
    password = "fixture-only-" + uuid4().hex
    with Session(engine) as db, db.begin():
        user = User(
            email=f"fixture-{uuid4().hex}@example.com",
            password_hash=hasher.hash(password),
            display_name="완료 검증용",
            email_verified=True,
            terms_version="fixture-terms-0",
            privacy_version="fixture-privacy-1",
        )
        db.add(user)
        admin_password = "admin-fixture-only-" + uuid4().hex
        admin = User(
            email=f"admin-{uuid4().hex}@example.com",
            password_hash=hasher.hash(admin_password),
            display_name="Local content admin",
            email_verified=True,
            role="content_admin",
            terms_version="fixture-terms-1",
            privacy_version="fixture-privacy-1",
        )
        db.add(admin)
        db.flush()
        content = db.get(Content, CONTENT_ID)
        snapshot = ContentSnapshot(
            content_id=content.id,
            content_revision=content.revision,
            **{
                name: getattr(content, name)
                for name in ContentSnapshot.model_fields
                if name not in ("content_id", "content_revision")
            },
        )
        time = now()
        row = PracticeSession(
            user_id=user.id,
            content_id=content.id,
            content=snapshot.model_dump(by_alias=True),
            created_at=time,
            expires_at=time + timedelta(hours=24),
            attempt_count=0,
            total_practice_duration_ms=0,
            revision=1,
        )
        db.add(row)
        db.flush()
        result = {
            "fixtureEmail": user.email,
            "fixturePassword": password,
            "completionSessionId": row.id,
            "adminEmail": admin.email,
            "adminPassword": admin_password,
        }
    print(json.dumps(result))


if __name__ == "__main__":
    main()
