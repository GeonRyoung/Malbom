import json
import subprocess
import sys
from pathlib import Path

import pytest


@pytest.mark.parametrize("optimized", [False, True])
@pytest.mark.parametrize("failure", ["project", "database", "writers"])
def test_backup_preconditions_cannot_be_optimized_away(tmp_path, optimized, failure):
    info = {
        "Config": {
            "Labels": {
                "com.docker.compose.project": "other"
                if failure == "project"
                else "malbom-api-regression"
            },
            "Env": [
                "POSTGRES_DB=other" if failure == "database" else "POSTGRES_DB=malbom_regression"
            ],
        }
    }
    code = f"""
from pathlib import Path
from scripts import check_backup_restore as check
check.ROOT = Path({str(tmp_path)!r})
def fake_command(command, **kwargs):
    if command[1] == "inspect": return {json.dumps([info]).encode()!r}
    if "--status" in command: return b"running" if {failure!r} == "writers" else b""
    return b"fixture-container"
def forbidden_sql(*args, **kwargs):
    raise SystemExit("Unsafe: SQL executed before the precondition failed")
check.subprocess.check_output = fake_command
check.sql = forbidden_sql
try:
    check.main()
except RuntimeError:
    pass
else:
    raise SystemExit("Unsafe: precondition was skipped")
"""
    result = subprocess.run(
        [sys.executable, *(["-O"] if optimized else []), "-c", code],
        cwd=Path(__file__).resolve().parents[1],
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr


@pytest.mark.parametrize("optimized", [False, True])
def test_proxy_contract_failure_survives_optimization(optimized):
    code = """
from email.message import Message
from io import BytesIO
from urllib.error import HTTPError
from scripts.check_proxy_errors import validate_problem
response = HTTPError("http://localhost/", 503, "", Message(), BytesIO(b'{"status":200}'))
try:
    validate_problem(response,503,"SERVICE_UNAVAILABLE","/api/")
except RuntimeError:
    pass
else:
    raise SystemExit("Invalid response was accepted")
"""
    result = subprocess.run(
        [sys.executable, *(["-O"] if optimized else []), "-c", code],
        cwd=Path(__file__).resolve().parents[1],
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
