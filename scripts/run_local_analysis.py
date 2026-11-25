"""Start the loopback comparison services and worker for a local WAS database.

Run with the same DATABASE_URL and CSRF_SECRET_KEY as the local API.
"""

import os
import secrets
import subprocess
import sys
import time
from contextlib import ExitStack
from urllib.error import URLError
from urllib.request import urlopen


def main():
    if not os.environ.get("DATABASE_URL") or not os.environ.get("CSRF_SECRET_KEY"):
        raise SystemExit("Set DATABASE_URL and CSRF_SECRET_KEY to match the local API.")
    env = dict(os.environ, ANALYSIS_SERVICE_KEY=secrets.token_urlsafe(32))
    services = (("ai", 8101), ("rag", 8102))
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    children = []
    with ExitStack() as stack:

        def start(*args):
            proc = subprocess.Popen([sys.executable, "-m", *args], env=env, creationflags=flags)
            stack.callback(proc.wait)
            stack.callback(proc.terminate)
            children.append(proc)
            return proc

        for name, port in services:
            origin = f"http://127.0.0.1:{port}"
            env[f"ANALYSIS_{name.upper()}_ORIGIN"] = origin
            proc = start(
                "uvicorn",
                f"app.analysis.{name}:app",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
                "--no-access-log",
            )
            deadline = time.monotonic() + 60
            while proc.poll() is None and time.monotonic() < deadline:
                try:
                    with urlopen(origin + "/health", timeout=3) as response:
                        if response.status == 200:
                            break
                except (URLError, TimeoutError):
                    time.sleep(0.2)
            else:
                raise SystemExit(f"{name} failed to start on {origin}")
        subprocess.run([sys.executable, "-m", "app.analysis.smoke"], env=env, check=True)
        start("app.analysis_worker")
        while all(p.poll() is None for p in children):
            time.sleep(1)
        raise SystemExit("A local analysis process exited.")


if __name__ == "__main__":
    main()
