"""Record the actual runtime without installing or upgrading model dependencies."""

import argparse
import importlib.metadata
import json
import platform
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

from scripts.verify_upstream import verify


def collect():
    distributions = {}
    for name in (
        "torch", "torchaudio", "numpy", "librosa", "opencv-python", "Levenshtein",
        "sk-video", "soundfile", "PyYAML", "pandas", "tqdm", "wandb",
        "jupyterlab", "ipykernel", "matplotlib",
    ):
        try:
            distributions[name] = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            distributions[name] = None
    commands = {name: shutil.which(name) for name in ("nvidia-smi", "ffmpeg", "ffprobe", "git")}
    gpu = {"status": "not_available"}
    if commands["nvidia-smi"]:
        try:
            proc = subprocess.run(
                [commands["nvidia-smi"], "--query-gpu=name,memory.total,driver_version",
                 "--format=csv,noheader"], capture_output=True, text=True, timeout=15,
            )
            gpu = {"status": "queried" if proc.returncode == 0 else "query_failed",
                   "returncode": proc.returncode, "stdout": proc.stdout.strip(),
                   "stderr": proc.stderr.strip()}
        except (OSError, subprocess.TimeoutExpired) as exc:
            gpu = {"status": "query_failed", "error": str(exc)}
    return {
        "collected_at": datetime.now(timezone.utc).isoformat(),
        "python": sys.version, "python_executable": sys.executable,
        "platform": platform.platform(), "distributions": distributions,
        "commands": commands, "gpu": gpu, "upstream": verify(),
        "checkpoint_loaded": False, "inference_reproduced": False,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    report = collect()
    text = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(text, encoding="utf-8")
    print(text, end="")
    return int(bool(report["upstream"]["errors"]))


if __name__ == "__main__":
    raise SystemExit(main())
