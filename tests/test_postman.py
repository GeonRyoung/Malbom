import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from scripts import run_postman
from tests.coach.test_http import COACH_HTTP_OPERATIONS

ROOT = Path(__file__).resolve().parents[1]


def test_postman_covers_every_implemented_operation():
    catalog = json.loads((ROOT / "contracts/api-catalog.json").read_text(encoding="utf-8"))
    collection = json.loads(
        (ROOT / "tests/postman/MalBom.local.postman_collection.json").read_text(encoding="utf-8")
    )
    expected = {
        item["operationId"] for item in catalog["operations"] if item["status"] == "implemented"
    }
    covered = {
        item["request"]["description"].removeprefix("operationId: ")
        for item in collection["item"]
        if item["request"]["description"].startswith("operationId: ")
    }
    # #56 uses three separate cookie jars and two internal workers. The same probe
    # asserts 2xx coverage per operation in CI and runs again on the deployed dev stack.
    import ast

    scenario = ast.parse((ROOT / "scripts/check_institution_http.py").read_text(encoding="utf-8"))
    institution_ops = {
        item["operationId"] for item in catalog["operations"] if item.get("issue") == 56
    }
    invoked = {
        node.args[0].value
        for node in ast.walk(scenario)
        if isinstance(node, ast.Call)
        and node.args
        and isinstance(node.args[0], ast.Constant)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr in ("p", "d", "t", "call")
    }
    assert institution_ops <= invoked
    # Coach uses its own DB-backed, multi-session HTTP scenario.
    assert covered | institution_ops | COACH_HTTP_OPERATIONS == expected
    defaults = {value["key"]: value["value"] for value in collection["variable"]}
    assert defaults["baseUrl"] == "http://127.0.0.1:18081/api/v1"
    assert defaults["mailpitUrl"] == "http://127.0.0.1:18026"
    # No shared cookies, passwords or tokens are saved in the committed artifact.
    assert set(defaults) == {"baseUrl", "mailpitUrl", "origin"}


@pytest.mark.parametrize("failure", ["missing_operation", "assertion", "runner_exit", "no_report"])
def test_http_runner_fails_closed_and_replaces_stale_summary(tmp_path, monkeypatch, failure):
    monkeypatch.setattr(run_postman, "ROOT", tmp_path)
    monkeypatch.setattr(run_postman, "revision_evidence", lambda: {"webSha": None})
    monkeypatch.setattr(run_postman.shutil, "which", lambda _: "npx")
    monkeypatch.setattr("sys.argv", ["run_postman.py", "--label", "test"])
    (tmp_path / "contracts").mkdir()
    (tmp_path / "contracts/api-catalog.json").write_text(
        json.dumps({"operations": [{"operationId": "health", "status": "implemented"}]}),
        encoding="utf-8",
    )
    artifacts = tmp_path / ".artifacts/postman"
    artifacts.mkdir(parents=True)
    summary = artifacts / "test.summary.json"
    summary.write_text('{"passed": true}', encoding="utf-8")

    def run(command, **kwargs):
        if command[0] == "docker":
            assert not summary.exists()
            return SimpleNamespace(stdout='{"fixturePassword":"private-test-value"}')
        if failure != "no_report":
            report = {
                "run": {
                    "executions": [
                        {
                            "item": {"request": {"description": "operationId: health"}},
                            "response": {"code": 500 if failure == "missing_operation" else 200},
                        }
                    ],
                    "stats": {"requests": {}, "assertions": {}},
                    "failures": ["private-test-value"] if failure == "assertion" else [],
                }
            }
            Path(command[-1]).write_text(json.dumps(report), encoding="utf-8")
        return SimpleNamespace(returncode=1 if failure == "runner_exit" else 0)

    monkeypatch.setattr(run_postman.subprocess, "run", run)
    with pytest.raises(SystemExit) as error:
        run_postman.main()
    assert error.value.code == 1
    if failure == "no_report":
        assert not summary.exists()
    else:
        assert json.loads(summary.read_text(encoding="utf-8"))["passed"] is False
        assert "private-test-value" not in summary.read_text(encoding="utf-8")
