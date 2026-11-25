"""Run all implemented APIs against the disposable Compose stack (never dev/main).

Start first: docker compose -f tests/integration/compose.yml up --build -d
Run: uv run python scripts/run_postman.py --label before
"""

import argparse
import hashlib
import json
import re
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def revision_evidence():
    """Identify the tested WAS/draft without claiming an approved web contract."""

    def git(*args):
        return subprocess.check_output(["git", *args], cwd=ROOT).decode("utf-8").strip()

    draft = ROOT / "contracts/openapi.draft.json"
    return {
        "wasSha": git("rev-parse", "HEAD"),
        "wasTrackedDirty": bool(git("status", "--porcelain", "--untracked-files=no")),
        "webSha": None,
        "contractSha": None,
        "draftContractSha256": hashlib.sha256(draft.read_bytes()).hexdigest(),
        "collectionSha256": hashlib.sha256(
            (ROOT / "tests/postman/MalBom.local.postman_collection.json").read_bytes()
        ).hexdigest(),
        "scope": "WAS HTTP regression only; no product web or approved shared contract",
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--label", default="latest")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", args.label):
        parser.error("label must contain only letters, digits, underscores or hyphens")
    npx = shutil.which("npx")
    if not npx:
        parser.error("Node.js / npx is required (Newman 6.2.1)")
    artifacts = ROOT / ".artifacts" / "postman"
    artifacts.mkdir(parents=True, exist_ok=True)
    evidence = revision_evidence()
    summary_path = artifacts / f"{args.label}.summary.json"
    # A failed seed/runner must not leave a previous successful summary behind.
    summary_path.unlink(missing_ok=True)
    seed = subprocess.run(
        [
            "docker",
            "compose",
            "-f",
            "tests/integration/compose.yml",
            "exec",
            "-T",
            "api",
            "python",
            "/fixtures/seed_postman.py",
        ],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    values = json.loads(seed.stdout)
    values.update(
        baseUrl="http://127.0.0.1:18081/api/v1",
        origin="http://localhost:5173",
        mailpitUrl="http://127.0.0.1:18026",
    )
    environment = artifacts / f"{args.label}.postman_environment.json"
    environment.write_text(
        json.dumps(
            {
                "name": "MalBom disposable local",
                "values": [
                    {"key": key, "value": value, "enabled": True} for key, value in values.items()
                ],
            }
        ),
        encoding="utf-8",
    )
    report = artifacts / f"{args.label}.json"
    report.unlink(missing_ok=True)
    result = subprocess.run(
        [
            npx,
            "--yes",
            "newman@6.2.1",
            "run",
            "tests/postman/MalBom.local.postman_collection.json",
            "--environment",
            str(environment),
            "--delay-request",
            "250",
            "--timeout-request",
            "10000",
            "--timeout-script",
            "15000",
            "--bail",
            "--reporters",
            "cli,json",
            "--reporter-json-export",
            str(report),
        ],
        cwd=ROOT,
    )
    if not report.exists():
        raise SystemExit(result.returncode or 1)
    if report.exists():
        data = json.loads(report.read_text(encoding="utf-8"))
        covered = set()
        for entry in data["run"]["executions"]:
            description = entry["item"]["request"].get("description", "")
            if isinstance(description, dict):
                description = description.get("content", "")
            if (
                description.startswith("operationId: ")
                and 200 <= entry.get("response", {}).get("code", 0) < 300
            ):
                covered.add(description.split(": ", 1)[1])
        catalog = json.loads((ROOT / "contracts/api-catalog.json").read_text(encoding="utf-8"))
        institution_ops = {r["operationId"] for r in catalog["operations"] if r.get("issue") == 56}
        if institution_ops and not result.returncode and not data["run"]["failures"]:
            compose = ["docker", "compose", "-f", "tests/integration/compose.yml"]
            subprocess.run(
                [*compose, "--profile", "analysis", "up", "-d", "analysis-worker"],
                cwd=ROOT,
                check=True,
            )
            runner = ROOT / "scripts/check_institution_http.py"
            check = subprocess.run(
                [
                    *compose,
                    "exec",
                    "-T",
                    "-e",
                    "INSTITUTION_SMOKE_PROFILE=ci",
                    "api",
                    "python",
                    "-",
                ],
                input=runner.read_bytes(),
                capture_output=True,
                cwd=ROOT,
                timeout=480,
            )
            if check.returncode:
                # Exceptions identify the operation/status. Never expose cookies or fixture data.
                message = check.stderr.decode("utf8", errors="replace").splitlines()
                for line in message:
                    frame = re.fullmatch(r'\s*File "<stdin>", line (\d+), in (\w+)', line)
                    if frame:
                        print(f"Institution scenario: {frame[2]} (line {frame[1]})")
                print(
                    next(
                        (
                            line
                            for line in reversed(message)
                            if re.fullmatch(
                                r"RuntimeError: [A-Za-z]+: HTTP [0-9]{3}, [A-Z_]+", line
                            )
                        ),
                        "Institution HTTP scenario failed",
                    )
                )
                raise SystemExit(check.returncode)
            verification = json.loads(check.stdout)
            if verification["cleanedUp"] and verification["profile"] == "ci":
                covered.update(institution_ops.intersection(verification["operations"]))
        expected = {
            row["operationId"]
            for row in json.loads(
                (ROOT / "contracts/api-catalog.json").read_text(encoding="utf-8")
            )["operations"]
            if row["status"] == "implemented"
        }
        summary = {
            **evidence,
            "operations": sorted(covered),
            "missing": sorted(expected - covered),
            "requests": data["run"]["stats"]["requests"],
            "assertions": data["run"]["stats"]["assertions"],
            "failures": len(data["run"]["failures"]),
            "runnerExitCode": result.returncode,
            "passed": not (result.returncode or expected - covered or data["run"]["failures"]),
            "completion": "real attempt API -> completion; synthetic analysis summary only",
        }
        summary_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
        print(
            f"Successful operation coverage: {len(covered)}/{len(expected)}; "
            f"failures={summary['failures']}"
        )
        if expected - covered or summary["failures"]:
            raise SystemExit(1)
    raise SystemExit(result.returncode)


if __name__ == "__main__":
    main()
