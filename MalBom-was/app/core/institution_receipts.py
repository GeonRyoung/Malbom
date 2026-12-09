"""Replay institution creations after the handler has rechecked current authorization."""

import hashlib
import json
from datetime import timedelta

from sqlalchemy import delete

from app.core import auth
from app.core.institution import conflict
from app.core.preconditions import require_idempotency_key
from app.db.institution_receipt import InstitutionReceipt


class Creation:
    def __init__(self, db, request, body):
        self.db = db
        self.user = request.state.auth_user_id
        self.key = request.headers.get("idempotency-key")
        self.previous = None
        if self.key is None:
            return
        require_idempotency_key(request)
        self.now = auth.now()
        self.hash = hashlib.sha256(
            json.dumps(
                [request.method, request.url.path, body.model_dump(mode="json")],
                sort_keys=True,
                ensure_ascii=False,
            ).encode()
        ).hexdigest()
        # The request transaction has already locked this user's row. The receipt
        # commits atomically with the resource and is never shared between owners.
        db.execute(
            delete(InstitutionReceipt).where(
                InstitutionReceipt.user_id == self.user, InstitutionReceipt.expires_at <= self.now
            )
        )
        receipt = db.get(InstitutionReceipt, (self.user, self.key))
        if receipt:
            if receipt.fingerprint != self.hash:
                raise conflict("IDEMPOTENCY_KEY_REUSED", "다른 요청에 사용한 키입니다.")
            self.previous = receipt.result

    def save(self, result):
        if self.key is not None:
            self.db.add(
                InstitutionReceipt(
                    user_id=self.user,
                    key=self.key,
                    fingerprint=self.hash,
                    result=result,
                    expires_at=self.now + timedelta(hours=24),
                )
            )
        return result
