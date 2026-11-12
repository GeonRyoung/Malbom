"""Run data preparation with a shared heartbeat for the GPU pipeline to observe."""

import argparse
import subprocess
import sys
import time
from pathlib import Path

from scripts.pipeline_status import read_status, write_status
from scripts.verify_upstream import ROOT


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    args, forwarded = parser.parse_known_args()
    output = args.output.resolve()
    status_path = output.with_name(f".{output.name}.worker.json")
    previous = read_status(status_path)
    if previous.get("state") == "running" and time.time() - previous["updated_at"] < 30:
        raise SystemExit(f"A preparation worker is already running; see {status_path}")
    command = [sys.executable, "-u", "-m", "scripts.prepare_phone_data",
               "--output", str(output), *forwarded]
    child = subprocess.Popen(command, cwd=ROOT)
    state, returncode = "failed", None
    try:
        while child.poll() is None:
            write_status(status_path, "running", bundle=str(output), child_pid=child.pid)
            time.sleep(5)
        returncode = child.returncode
        state = "completed" if returncode == 0 else "failed"
    except KeyboardInterrupt:
        state = "paused"
        raise
    finally:
        if child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        write_status(status_path, state, bundle=str(output), returncode=child.returncode)
    return returncode


if __name__ == "__main__":
    raise SystemExit(main())
