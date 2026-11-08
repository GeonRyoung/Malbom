import hashlib
import json
import subprocess

import pytest

from scripts import db_backup


def test_failed_backup_removes_only_new_partial_output(tmp_path, monkeypatch):
    existing = tmp_path / "previous-backup"
    existing.mkdir()
    (existing / "database.dump").write_bytes(b"keep")

    def docker(*args, **kwargs):
        if args[0] == "inspect":
            info = [
                {
                    "Id": "source-id",
                    "Image": "image-id",
                    "Config": {"Labels": {"com.docker.compose.service": "db"}},
                }
            ]
            return subprocess.CompletedProcess(args, 0, stdout=json.dumps(info).encode())
        assert args[1] == "source-id"
        kwargs["stdout"].write(b"partial data")
        raise subprocess.CalledProcessError(1, ["pg_dump"])

    monkeypatch.setattr(db_backup, "docker", docker)
    monkeypatch.setattr(db_backup, "sql", lambda *a: "170009")
    with pytest.raises(subprocess.CalledProcessError):
        db_backup.backup("source-name", "malbom", tmp_path)
    assert list(tmp_path.iterdir()) == [existing]
    assert (existing / "database.dump").read_bytes() == b"keep"


@pytest.mark.parametrize("problem", ["bytes", "checksum", "format", "missing"])
def test_bad_archive_rejected_before_creating_restore_database(tmp_path, monkeypatch, problem):
    data = b"PGDMPfixture"
    (tmp_path / "database.dump").write_bytes(data)
    manifest = {
        "format": 1,
        "postgresMajor": 17,
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
    }
    if problem == "bytes":
        manifest["bytes"] += 1
    elif problem == "checksum":
        manifest["sha256"] = "0" * 64
    elif problem == "format":
        manifest["format"] = 99
    else:
        (tmp_path / "database.dump").unlink()
    (tmp_path / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    monkeypatch.setattr(db_backup, "docker", lambda *a, **kw: pytest.fail("Docker called"))
    with pytest.raises((ValueError, FileNotFoundError)):
        db_backup.restore_drill(tmp_path, "0009")


@pytest.mark.parametrize("failure", ["restore", "revision"])
def test_restore_failure_cleans_only_its_new_container(tmp_path, monkeypatch, failure):
    archive = tmp_path / "database.dump"
    archive.write_bytes(b"PGDMPtest")
    monkeypatch.setattr(db_backup, "validate_archive", lambda _: (archive, {"sha256": "test"}))
    calls = []

    def docker(*args, **kwargs):
        calls.append(args)
        if "pg_restore" in args and failure == "restore":
            raise subprocess.CalledProcessError(1, ["docker"])
        return subprocess.CompletedProcess(args, 0, stdout=b"new-restore-container\n")

    monkeypatch.setattr(db_backup, "docker", docker)
    monkeypatch.setattr(db_backup, "sql", lambda *a: "wrong-revision")
    with pytest.raises((ValueError, subprocess.CalledProcessError)):
        db_backup.restore_drill(tmp_path, "0009")
    assert calls[-1] == ("rm", "--force", "--volumes", "new-restore-container")
    assert "none" in calls[0] and "--publish" not in calls[0] and "--volume" not in calls[0]
    assert archive.exists()
