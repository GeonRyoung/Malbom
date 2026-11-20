import hashlib
import json
import os
import sys
from pathlib import Path

ASSETS = Path(__file__).resolve().parent
AI = ASSETS.parents[1]
EXP = Path(os.environ.get("MALBOM_RUN_DIR", ASSETS / ".local")).resolve()
TRANSFER = Path(os.environ.get("MALBOM_TRANSFER", AI)).resolve()
BASE = Path(os.environ.get("MALBOM_BASE_HEAD", TRANSFER / "reports/local/phone_ctc_20261111T092359542177Z/best.pt"))
sys.path.insert(0, str(AI))
sys.dont_write_bytecode = True

def read(path):
    return json.loads(path.read_text(encoding="utf-8"))

def rows(path):
    with path.open(encoding="utf-8") as stream:
        for line in stream:
            yield json.loads(line)

def line(record):
    return json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n"

def save(path, record):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)

def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()
