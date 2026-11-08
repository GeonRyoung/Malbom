"""Roundtrip the stopped disposable regression stack; never use dev/main data."""

import json
import subprocess
from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory

from scripts.db_backup import backup, restore_drill, sql

ROOT = Path(__file__).resolve().parents[1]


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def fingerprints(container, database):
    tables = sql(
        container,
        database,
        "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
    )
    result = {}
    for table in tables.splitlines():
        quoted = '"' + table.replace('"', '""') + '"'
        result[table] = sql(
            container,
            database,
            "SELECT md5(coalesce(string_agg(row_to_json(t)::text, '' "
            f"ORDER BY row_to_json(t)::text), '')) FROM {quoted} t",
        )
    return result


def main():
    summary = ROOT / ".artifacts/backup-restore.summary.json"
    summary.unlink(missing_ok=True)
    compose = ["docker", "compose", "-f", "tests/integration/compose.yml"]
    container = subprocess.check_output([*compose, "ps", "-q", "db"], cwd=ROOT).decode().strip()
    if not container:
        raise RuntimeError("Start the disposable regression stack first")
    info = json.loads(subprocess.check_output(["docker", "inspect", container]))[0]
    require(
        info["Config"]["Labels"].get("com.docker.compose.project") == "malbom-api-regression",
        "Only the disposable Compose project is allowed",
    )
    require(
        "POSTGRES_DB=malbom_regression" in info["Config"]["Env"],
        "Only the disposable fixture database is allowed",
    )
    # Caller must stop writers first; reject a live API/worker rather than stopping it implicitly.
    for service in ("api", "worker", "nginx"):
        require(
            not subprocess.check_output(
                [*compose, "ps", "--status", "running", "-q", service], cwd=ROOT
            ).strip(),
            "Stop fixture writers before comparing the snapshot",
        )
    # The HTTP suite deletes its main user. Keep a synthetic attempt so restore coverage
    # includes a nonempty nested analysis summary and its session aggregate, not empty tables.
    sql(
        container,
        "malbom_regression",
        """
        BEGIN;
        INSERT INTO practice_attempts
          (id, session_id, ordinal, practice_duration_ms, self_rating,
           analysis_status, analysis_summary, recorded_at)
        SELECT '00000000-0000-4000-8000-000000000001', id, 1, 2000, 'normal',
          'succeeded', '{"feedbackCards":[{"title":"복원 검증","message":"합성 요약"}],
                         "soundGraph":null}',
          CURRENT_TIMESTAMP
        FROM practice_sessions WHERE attempt_count=0 ORDER BY id LIMIT 1
        ON CONFLICT DO NOTHING;
        UPDATE practice_sessions SET attempt_count=1, total_practice_duration_ms=2000,
          revision=revision+1
        WHERE attempt_count=0 AND id IN (SELECT session_id FROM practice_attempts
          WHERE id='00000000-0000-4000-8000-000000000001');
        COMMIT;
    """,
    )
    require(
        int(sql(container, "malbom_regression", "SELECT count(*) FROM practice_attempts")) > 0,
        "Missing attempt fixture",
    )
    before = fingerprints(container, "malbom_regression")
    require(
        int(sql(container, "malbom_regression", "SELECT count(*) FROM users")) > 0,
        "Missing user fixture",
    )
    folder = backup(container, "malbom_regression", ROOT / ".artifacts/backups")
    revision = ScriptDirectory.from_config(Config(str(ROOT / "alembic.ini"))).get_current_head()

    def verify_rows(restored):
        require(fingerprints(restored, "malbom_restore") == before, "Restored data mismatch")
        require(
            sql(
                restored,
                "malbom_restore",
                "SELECT count(*) FROM pg_constraint WHERE NOT convalidated",
            )
            == "0",
            "Unvalidated constraints after restore",
        )

    report = restore_drill(folder, revision, inspect_restored=verify_rows)
    require(fingerprints(container, "malbom_regression") == before, "Source data changed")
    report["allPublicTableDataMatched"] = True
    report["sourceUnchanged"] = True
    summary.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print("Backup restore passed: all public table data matched; source unchanged")


if __name__ == "__main__":
    main()
