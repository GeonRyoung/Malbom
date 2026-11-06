from functools import lru_cache
from secrets import token_urlsafe

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from argon2.profiles import RFC_9106_LOW_MEMORY

hasher = PasswordHasher.from_parameters(RFC_9106_LOW_MEMORY)


@lru_cache(maxsize=1)
def dummy_hash() -> str:
    return hasher.hash(token_urlsafe(32))


def verify_password(encoded: str | None, password: str) -> bool:
    try:
        matched = hasher.verify(encoded or dummy_hash(), password)
        return encoded is not None and matched
    except (VerificationError, InvalidHashError):
        return False
