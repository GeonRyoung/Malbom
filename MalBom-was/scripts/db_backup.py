"""PostgreSQL 17 backup and isolated restore drill. Never restores over a live DB."""

import argparse
import hashlib
import json
import os
import re
import subprocess
import time
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4


def docker(*args, **kwargs):
    return subprocess.run(["docker", *args], check=True, stderr=subprocess.PIPE, **kwargs)


def sql(container, database, query):
    return (
        docker(
            "exec",
            container,
            "psql",
            "-X",
            "-U",
            "malbom",
            "-d",
            database,
            "-v",
            "ON_ERROR_STOP=1",
            "-At",
            "-c",
            query,
            stdout=subprocess.PIPE,
        )
        .stdout.decode()
        .strip()
    )


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def backup(container, database, output):
    if not re.fullmatch(r"[a-zA-Z0-9_]+", database):
        raise ValueError("Invalid database name")
    info = json.loads(docker("inspect", container, stdout=subprocess.PIPE).stdout)[0]
    if info["Config"].get("Labels", {}).get("com.docker.compose.service") != "db":
        raise ValueError("Source must be the explicitly selected Compose db service")
    # Pin the container ID so a replacement with the same name cannot change the source.
    source = info["Id"]
    if not sql(source, database, "SHOW server_version_num").startswith("17"):
        raise ValueError("Only PostgreSQL 17 is supported")
    output.mkdir(parents=True, exist_ok=True, mode=0o700)
    folder = output / (datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ-") + uuid4().hex)
    folder.mkdir(mode=0o700)
    partial = folder / "database.dump.partial"
    archive = folder / "database.dump"
    try:
        with partial.open("xb") as stream:
            os.chmod(partial, 0o600)
            docker(
                "exec",
                source,
                "pg_dump",
                "-U",
                "malbom",
                "-d",
                database,
                "--format=custom",
                "--no-owner",
                "--no-acl",
                stdout=stream,
            )
            stream.flush()
            os.fsync(stream.fileno())
        with partial.open("rb") as stream:
            if stream.read(5) != b"PGDMP":
                raise ValueError("Invalid pg_dump archive")
        partial.rename(archive)
        manifest = {
            "format": 1,
            "createdAt": datetime.now(UTC).isoformat(),
            "database": database,
            "postgresMajor": 17,
            "sourceImageId": info["Image"],
            "sha256": digest(archive),
            "bytes": archive.stat().st_size,
        }
        path = folder / "manifest.json"
        with path.open("x", encoding="utf-8") as stream:
            os.chmod(path, 0o600)
            json.dump(manifest, stream, indent=2)
        return folder
    except BaseException:
        # Only this invocation's unique, incomplete output is removed.
        for path in (partial, archive, folder / "manifest.json"):
            path.unlink(missing_ok=True)
        folder.rmdir()
        raise


def validate_archive(folder):
    archive = folder / "database.dump"
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("format") != 1 or manifest.get("postgresMajor") != 17:
        raise ValueError("Unsupported backup format")
    if archive.stat().st_size != manifest["bytes"] or digest(archive) != manifest["sha256"]:
        raise ValueError("Backup checksum/size mismatch")
    return archive, manifest


def restore_drill(folder, expected_revision, inspect_restored=None):
    archive, manifest = validate_archive(folder)
    name = "malbom-restore-drill-" + uuid4().hex
    container = None
    started = time.monotonic()
    try:
        # No source volumes, published ports, network, API or mail worker.
        container = (
            docker(
                "create",
                "--name",
                name,
                "--network",
                "none",
                "--label",
                "malbom.restore-drill=true",
                "--tmpfs",
                "/var/lib/postgresql/data:rw,nosuid,nodev",
                "--env",
                "POSTGRES_USER=malbom",
                "--env",
                "POSTGRES_DB=malbom_restore",
                "--env",
                "POSTGRES_PASSWORD=" + uuid4().hex,
                "postgres:17",
                stdout=subprocess.PIPE,
            )
            .stdout.decode()
            .strip()
        )
        docker("start", container, stdout=subprocess.DEVNULL)
        for _ in range(60):
            try:
                sql(container, "malbom_restore", "SELECT 1")
                # Docker's entrypoint initially starts a temporary socket-only server.
                docker(
                    "exec",
                    container,
                    "pg_isready",
                    "-h",
                    "127.0.0.1",
                    "-U",
                    "malbom",
                    "-d",
                    "malbom_restore",
                    stdout=subprocess.DEVNULL,
                )
                break
            except subprocess.CalledProcessError:
                time.sleep(1)
        else:
            raise RuntimeError("Restore database did not become ready")
        with archive.open("rb") as stream:
            docker(
                "exec",
                "-i",
                container,
                "pg_restore",
                "-U",
                "malbom",
                "-d",
                "malbom_restore",
                "--no-owner",
                "--no-acl",
                "--single-transaction",
                "--exit-on-error",
                stdin=stream,
                stdout=subprocess.DEVNULL,
            )
        revision = sql(container, "malbom_restore", "SELECT version_num FROM alembic_version")
        if revision != expected_revision:
            raise ValueError("Restored migration revision does not match expected application")
        tables = sql(
            container,
            "malbom_restore",
            "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
        )
        counts = {}
        for table in tables.splitlines():
            quoted = '"' + table.replace('"', '""') + '"'
            counts[table] = int(sql(container, "malbom_restore", f"SELECT count(*) FROM {quoted}"))
        if inspect_restored:
            inspect_restored(container)
        return {
            "passed": True,
            "archiveSha256": manifest["sha256"],
            "revision": revision,
            "tableCounts": counts,
            "elapsedSeconds": round(time.monotonic() - started, 2),
            "scope": "isolated DB restore; no application traffic or production cutover",
        }
    finally:
        if container:
            docker("rm", "--force", "--volumes", container, stdout=subprocess.DEVNULL)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("backup")
    create.add_argument("--container", required=True)
    create.add_argument("--database", default="malbom")
    create.add_argument("--output", type=Path, required=True)
    verify = commands.add_parser("verify")
    verify.add_argument("folder", type=Path)
    verify.add_argument("--expected-revision", required=True)
    args = parser.parse_args()
    try:
        if args.command == "backup":
            print(backup(args.container, args.database, args.output))
        else:
            print(json.dumps(restore_drill(args.folder, args.expected_revision), indent=2))
    except (ValueError, RuntimeError, OSError, subprocess.CalledProcessError) as exc:
        # PostgreSQL stderr can contain row values or SQL: do not expose it in CI logs.
        parser.exit(
            1, f"Backup/restore failed ({type(exc).__name__}); no live restore performed.\n"
        )


if __name__ == "__main__":
    main()
