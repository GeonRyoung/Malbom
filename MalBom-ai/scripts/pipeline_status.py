"""Write observable pipeline state atomically in the shared project directory."""

import json
import os
import tempfile
import time
from pathlib import Path


def write_status(path, state, **details):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {"state": state, "updated_at": time.time(), "pid": os.getpid(), **details}
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent,
                                         prefix=f".{path.name}-", delete=False) as stream:
            temporary = Path(stream.name)
            json.dump(payload, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
        temporary.replace(path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def read_status(path):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
