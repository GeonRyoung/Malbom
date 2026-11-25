"""Run the real Web routes against the real WAS FastAPI app on loopback."""

import json
import os
import socket
import subprocess
import threading
import time
from pathlib import Path

import pytest
import uvicorn
from sqlalchemy import update

from app.core import auth
from app.core.config import get_settings
from app.db.auth import User
from app.db.device import DeviceBinding
from app.main import create_app
from tests.coach import test_http
from tests.coach.test_http import ORIGIN

pilot = test_http.pilot


def test_web_http_contract(pilot, monkeypatch, tmp_path):
    web = os.environ.get("MALBOM_WEB_CONTRACT_DIR")
    if not web:
        pytest.skip("Set MALBOM_WEB_CONTRACT_DIR to the assembled Web snapshot")
    clients, ids, model, _ = pilot
    monkeypatch.setenv("CURRENT_TERMS_VERSION", "synthetic-v1")
    monkeypatch.setenv("CURRENT_PRIVACY_VERSION", "synthetic-v1")
    get_settings.cache_clear()
    cookies = {role: client.cookies.get(auth.COOKIE) for role, client in clients.items()}
    with auth.transaction() as db:
        db.execute(
            update(User).values(terms_version="synthetic-v1", privacy_version="synthetic-v1")
        )
        for i, role in enumerate(("child", "child2")):
            db.add(
                DeviceBinding(
                    learner_id=ids[f"learner{i}"],
                    session_hash=auth.token_hash(cookies[role]),
                    name="Synthetic test device",
                    linked_at=auth.now(),
                )
            )
    model.side_effect = ['{"choice":"c1"}', '{"choice":"c1"}']
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        url = f"http://127.0.0.1:{sock.getsockname()[1]}"
        server = uvicorn.Server(uvicorn.Config(create_app(), lifespan="off", log_level="warning"))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            end = time.monotonic() + 8
            while not server.started and thread.is_alive() and time.monotonic() < end:
                time.sleep(0.01)
            assert server.started, "Loopback WAS did not start"
            config = {
                "url": url,
                "origin": ORIGIN,
                "ids": ids,
                "cookies": {role: f"{auth.COOKIE}={token}" for role, token in cookies.items()},
            }
            root = Path(web).resolve()
            config_file = tmp_path / "web-config.json"
            config_file.touch(mode=0o600)
            config_file.write_text(json.dumps(config))
            run = subprocess.run(
                [
                    "node",
                    "node_modules/vitest/vitest.mjs",
                    "run",
                    "--config",
                    "vitest.config.ts",
                    "src/features/coach/tests/live-contract.test.tsx",
                ],
                text=True,
                capture_output=True,
                timeout=65,
                cwd=root,
                env={**os.environ, "MALBOM_LIVE_HTTP": str(config_file)},
            )
            assert run.returncode == 0, run.stdout + run.stderr
            assert [call.args[0].intent for call in model.call_args_list] == ["summary", "summary"]
        finally:
            server.should_exit = True
            thread.join(timeout=8)
            assert not thread.is_alive()
