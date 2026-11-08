"""Bounded, revision-aware cache for an operator-provided SHA-256 password blocklist."""

import os
import re
import stat
from functools import lru_cache
from pathlib import Path
from threading import Lock

_lock = Lock()
_hash_pattern = re.compile(r"[0-9a-fA-F]{64}")


def _signature(value):
    return (
        value.st_dev,
        value.st_ino,
        value.st_size,
        value.st_mtime_ns,
        # Windows path stat and fstat can disagree on ctime; file identity + mtime
        # still detects replacement. POSIX ctime also catches permission/metadata changes.
        value.st_ctime_ns if os.name != "nt" else 0,
        value.st_mode,
    )


@lru_cache(maxsize=1)
def _load(path, signature):
    hashes = set()
    with path.open(encoding="utf-8") as stream:
        if _signature(os.fstat(stream.fileno())) != signature:
            raise OSError("Blocklist changed before read")
        for line in stream:
            value = line.strip()
            if not value or line.startswith("#"):
                continue
            if not _hash_pattern.fullmatch(value):
                raise ValueError("Invalid blocklist")
            hashes.add(bytes.fromhex(value))
        if _signature(os.fstat(stream.fileno())) != signature:
            raise OSError("Blocklist changed during read")
    if not hashes or _signature(path.stat()) != signature:
        raise ValueError("Empty or replaced blocklist")
    return frozenset(hashes)


def password_hashes(filename):
    path = Path(filename)
    # Serializing cache fills avoids parsing the same large file in every concurrent worker.
    # Always stat first: missing, replaced or corrupted files must not use the old cache.
    with _lock:
        metadata = path.stat()
        if not stat.S_ISREG(metadata.st_mode):
            raise ValueError("Blocklist must be a regular file")
        return _load(path, _signature(metadata))
