"""로컬 Vite + Mailpit 전용 브라우저 통합 확인. 운영 주소에는 실행하지 않는다.

uv run --with playwright python scripts/check_browser_signup.py
"""

import argparse
import json
import re
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit
from uuid import uuid4

from playwright.sync_api import sync_playwright


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://localhost:5173")
    parser.add_argument("--mailpit-url", default="http://127.0.0.1:18026")
    args = parser.parse_args()
    for url in (args.base_url, args.mailpit_url):
        if urlsplit(url).hostname not in {"localhost", "127.0.0.1", "::1"}:
            parser.error("Only isolated localhost test fixtures are allowed")
    password = "browser integration test " + uuid4().hex
    email = f"browser-{uuid4().hex}@example.com"
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        context = browser.new_context()
        page = context.new_page()
        page.goto(args.base_url)

        def request(path, method="GET", body=None, token=None):
            return page.evaluate(
                """async ({path,method,body,token}) => {
                const headers = {};
                if (body !== null) headers['Content-Type'] = 'application/json';
                if (token) headers['X-CSRF-Token'] = token;
                const r = await fetch('/api/v1'+path, {method, headers,
                  credentials:'same-origin',
                  body: body === null ? undefined : JSON.stringify(body)});
                return {status:r.status, body:r.status === 204 ? null : await r.json()};
            }""",
                dict(path=path, method=method, body=body, token=token),
            )

        policy = request("/policies/current")
        assert policy["status"] == 200
        csrf = request("/auth/csrf")
        assert csrf["status"] == 200 and not csrf["body"]["authenticated"]
        old = next(c for c in context.cookies() if c["name"] == "malbom_session")
        assert old["httpOnly"] and old["sameSite"] == "Lax"
        assert "malbom_session" not in page.evaluate("document.cookie")
        assert request("/users/me")["status"] == 401
        registered = request(
            "/auth/registrations",
            "POST",
            {
                "email": email,
                "password": password,
                "displayName": "브라우저 테스트",
                "consent": {
                    "termsVersion": policy["body"]["terms"]["version"],
                    "privacyVersion": policy["body"]["privacy"]["version"],
                    "termsAccepted": True,
                    "privacyAccepted": True,
                },
            },
            csrf["body"]["csrfToken"],
        )
        assert registered["status"] == 202
        deadline = time.monotonic() + 30
        message = None
        while time.monotonic() < deadline:
            with urllib.request.urlopen(args.mailpit_url + "/api/v1/messages", timeout=5) as r:
                messages = json.load(r)["messages"]
            found = next((m for m in messages if any(t["Address"] == email for t in m["To"])), None)
            if found:
                with urllib.request.urlopen(
                    args.mailpit_url + "/view/" + found["ID"] + ".txt", timeout=5
                ) as r:
                    message = r.read().decode("utf-8")
                break
            time.sleep(1)
        assert message is not None, "Worker did not deliver to local Mailpit"
        token = re.search(r"#token=([A-Za-z0-9_-]{43})", message).group(1)
        assert (
            request(
                "/auth/email-verifications/confirm",
                "POST",
                {"token": token, "password": password},
                csrf["body"]["csrfToken"],
            )["status"]
            == 204
        )
        login = request(
            "/auth/login", "POST", {"email": email, "password": password}, csrf["body"]["csrfToken"]
        )
        assert login["status"] == 200
        current = next(c for c in context.cookies() if c["name"] == "malbom_session")
        assert current["value"] != old["value"]
        assert login["body"]["csrfToken"] != csrf["body"]["csrfToken"]
        assert request("/users/me")["status"] == 200
        assert request("/auth/logout", "POST", token=login["body"]["csrfToken"])["status"] == 204
        assert request("/users/me")["status"] == 401
        assert not any(c["name"] == "malbom_session" for c in context.cookies())
        assert page.evaluate("localStorage.length") == 0
        browser.close()
    print("PASS: Chrome/Vite/Nginx signup -> SMTP -> verification -> login -> me -> logout")
    print("PASS: HttpOnly cookie, session/CSRF rotation, logout cookie removal, no localStorage")


if __name__ == "__main__":
    main()
