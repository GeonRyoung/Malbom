import hashlib
import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.core import blocklist, signup
from app.core.errors import ProblemError


@pytest.fixture
def block_file(tmp_path, monkeypatch):
    path = tmp_path / "passwords.sha256"
    path.write_text(hashlib.sha256(b"blocked-one").hexdigest(), encoding="utf-8")
    monkeypatch.setattr(
        signup.auth, "auth_settings", lambda: SimpleNamespace(password_blocklist_path=str(path))
    )
    blocklist._load.cache_clear()
    yield path
    blocklist._load.cache_clear()


def test_parallel_checks_read_once_without_caching_passwords(block_file, monkeypatch):
    original = Path.open
    reads = []

    def counted(path, *args, **kwargs):
        if path == block_file:
            reads.append(path)
        return original(path, *args, **kwargs)

    monkeypatch.setattr(Path, "open", counted)
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(signup.validate_new_password, ["allowed"] * 24))
    assert len(reads) == 1
    with pytest.raises(ProblemError) as error:
        signup.validate_new_password("blocked-one")
    assert error.value.code == "PASSWORD_NOT_ALLOWED"
    assert len(reads) == 1


def test_atomic_replacement_same_size_and_mtime_is_reloaded(block_file):
    signup.validate_new_password("blocked-two")
    old = block_file.stat()
    replacement = block_file.with_suffix(".new")
    replacement.write_text(hashlib.sha256(b"blocked-two").hexdigest(), encoding="utf-8")
    os.utime(replacement, ns=(old.st_atime_ns, old.st_mtime_ns))
    replacement.replace(block_file)
    with pytest.raises(ProblemError) as error:
        signup.validate_new_password("blocked-two")
    assert error.value.code == "PASSWORD_NOT_ALLOWED"
    signup.validate_new_password("blocked-one")


@pytest.mark.parametrize("state", ["missing", "empty", "invalid", "directory", "invalid_utf8"])
def test_invalid_changed_file_fails_closed(block_file, state):
    signup.validate_new_password("allowed")
    if state == "missing":
        block_file.unlink()
    elif state == "directory":
        block_file.unlink()
        block_file.mkdir()
    elif state == "invalid_utf8":
        block_file.write_bytes(b"\xff")
    else:
        block_file.write_text("" if state == "empty" else "not-a-hash", encoding="utf-8")
    with pytest.raises(ProblemError) as error:
        signup.validate_new_password("allowed")
    assert error.value.code == "SERVICE_UNAVAILABLE"


def test_in_place_update_and_uppercase_comments(block_file):
    signup.validate_new_password("blocked-two")
    block_file.write_text(
        "# comment\n\n" + hashlib.sha256(b"blocked-two").hexdigest().upper(), encoding="utf-8"
    )
    with pytest.raises(ProblemError) as error:
        signup.validate_new_password("blocked-two")
    assert error.value.code == "PASSWORD_NOT_ALLOWED"


def test_file_changed_while_loading_is_not_cached(block_file, monkeypatch):
    original = Path.open

    @contextmanager
    def changing_open(path, *args, **kwargs):
        with original(path, *args, **kwargs) as stream:

            class ChangedDuringRead:
                def fileno(self):
                    return stream.fileno()

                def __iter__(self):
                    yield from stream
                    with original(path, "w", encoding="utf-8") as writer:
                        writer.write("invalid-new-file")

            yield ChangedDuringRead()

    monkeypatch.setattr(Path, "open", changing_open)
    with pytest.raises(ProblemError) as error:
        signup.validate_new_password("allowed")
    assert error.value.code == "SERVICE_UNAVAILABLE"
    assert blocklist._load.cache_info().currsize == 0
