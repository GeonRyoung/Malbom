"""Verify vendored files against the Git blob IDs of the pinned upstream commit."""

import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def verify(root=ROOT):
    lock = json.loads((root / "third_party/olkavs.lock.json").read_text(encoding="utf-8"))
    errors = []
    for entry in lock["files"]:
        path = root / "third_party/olkavs" / entry["path"]
        if not path.is_file():
            errors.append({"path": entry["path"], "reason": "missing"})
            continue
        data = path.read_bytes()
        blob = b"blob " + str(len(data)).encode("ascii") + b"\0" + data
        actual = hashlib.sha1(blob).hexdigest()
        if actual != entry["git_blob_sha1"]:
            errors.append({"path": entry["path"], "reason": "modified", "actual": actual})
    return {"commit": lock["commit"], "files_checked": len(lock["files"]), "errors": errors}


if __name__ == "__main__":
    report = verify()
    print(json.dumps(report, ensure_ascii=False, indent=2))
    raise SystemExit(bool(report["errors"]))
