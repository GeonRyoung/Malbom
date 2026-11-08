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
    parser.add_argument("--practice", action="store_true", help="Also check seeded practice APIs")
    parser.add_argument("--password-reset", action="store_true")
    parser.add_argument("--password-change", action="store_true")
    parser.add_argument("--account-deletion", action="store_true")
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

        def request(path, method="GET", body=None, token=None, extra_headers=None):
            return page.evaluate(
                """async ({path,method,body,token,extra_headers}) => {
                const headers = {...extra_headers};
                if (body !== null) headers['Content-Type'] = 'application/json';
                if (token) headers['X-CSRF-Token'] = token;
                const r = await fetch('/api/v1'+path, {method, headers,
                  credentials:'same-origin',
                  body: body === null ? undefined : JSON.stringify(body)});
                return {status:r.status, headers:Object.fromEntries(r.headers),
                  body:r.status === 204 ? null : await r.json()};
            }""",
                dict(path=path, method=method, body=body, token=token, extra_headers=extra_headers),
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
        if args.practice:
            token = login["body"]["csrfToken"]
            contents = request("/contents")
            assert contents["status"] == 200 and contents["body"]["items"], (
                "Seed test contents first"
            )
            content = contents["body"]["items"][0]
            body = {"contentId": content["id"], "contentRevision": content["revision"]}
            headers = {"Idempotency-Key": str(uuid4())}
            started = request("/practice-sessions", "POST", body, token, headers)
            assert started["status"] == 201
            replay = request("/practice-sessions", "POST", body, token, headers)
            assert replay["body"] == started["body"]
            assert replay["headers"]["idempotency-replayed"] == "true"
            path = "/practice-sessions/" + started["body"]["id"]
            page.reload()
            assert request(path)["body"] == started["body"]
            assert (
                request("/practice-sessions?status=in_progress")["body"]["items"][0]
                == started["body"]
            )
            end_headers = {"Idempotency-Key": str(uuid4()), "If-Match": started["headers"]["etag"]}
            empty = request(path + "/complete", "POST", token=token, extra_headers=end_headers)
            assert empty["status"] == 409 and empty["body"]["code"] == "NO_ATTEMPTS"
            attempt_body = {
                "practiceDurationMs": 2000,
                "analysisStatus": "succeeded",
                "analysisSummary": {
                    "feedbackCards": [{"title": "Fixture", "message": "Synthetic feedback"}],
                    "soundGraph": None,
                },
            }
            attempt_headers = {"Idempotency-Key": str(uuid4())}
            saved = request(path + "/attempts", "POST", attempt_body, token, attempt_headers)
            assert saved["status"] == 201 and saved["body"]["ordinal"] == 1
            replay = request(path + "/attempts", "POST", attempt_body, token, attempt_headers)
            assert replay["status"] == 201 and replay["body"] == saved["body"]
            assert replay["headers"]["idempotency-replayed"] == "true"
            page.reload()
            assert request(path + "/attempts")["body"]["items"] == [saved["body"]]
            assert request(path + "/attempts/" + saved["body"]["id"])["body"] == saved["body"]
            latest = request(path)
            assert latest["body"]["attemptCount"] == 1
            assert latest["body"]["totalPracticeDurationMs"] == 2000
            assert latest["headers"]["etag"] != started["headers"]["etag"]
            end_headers = {"Idempotency-Key": str(uuid4()), "If-Match": latest["headers"]["etag"]}
            completed = request(path + "/complete", "POST", token=token, extra_headers=end_headers)
            assert completed["status"] == 200 and completed["body"]["status"] == "completed"
            assert (
                request("/practice-sessions?status=completed")["body"]["items"][0]
                == completed["body"]
            )
            replay = request(path + "/attempts", "POST", attempt_body, token, attempt_headers)
            assert replay["status"] == 201 and replay["body"] == saved["body"]
            started = request(
                "/practice-sessions", "POST", body, token, {"Idempotency-Key": str(uuid4())}
            )
            assert started["status"] == 201
            path = "/practice-sessions/" + started["body"]["id"]
            end_headers = {"Idempotency-Key": str(uuid4()), "If-Match": started["headers"]["etag"]}
            ended = request(path + "/abandon", "POST", token=token, extra_headers=end_headers)
            assert ended["status"] == 200 and ended["body"]["status"] == "abandoned"
            assert ended["headers"]["etag"] != started["headers"]["etag"]
            assert (
                request("/practice-sessions?status=abandoned")["body"]["items"][0] == ended["body"]
            )
        if args.password_reset:
            reset = request(
                "/auth/password-resets", "POST", {"email": email}, login["body"]["csrfToken"]
            )
            assert reset["status"] == 202
            assert request("/users/me")["status"] == 200
            deadline = time.monotonic() + 30
            reset_token = None
            while time.monotonic() < deadline:
                with urllib.request.urlopen(args.mailpit_url + "/api/v1/messages", timeout=5) as r:
                    messages = json.load(r)["messages"]
                found = next(
                    (m for m in messages if any(t["Address"] == email for t in m["To"])), None
                )
                if found:
                    with urllib.request.urlopen(
                        args.mailpit_url + "/view/" + found["ID"] + ".txt", timeout=5
                    ) as r:
                        text = r.read().decode("utf-8")
                    match = re.search(r"/reset-password#token=([A-Za-z0-9_-]{43})", text)
                    if match:
                        reset_token = match.group(1)
                        break
                time.sleep(1)
            assert reset_token, "Reset mail did not arrive"
            new_password = "reset browser password " + uuid4().hex
            confirmed = request(
                "/auth/password-resets/confirm",
                "POST",
                {"token": reset_token, "newPassword": new_password},
                login["body"]["csrfToken"],
            )
            assert confirmed["status"] == 204
            assert not any(c["name"] == "malbom_session" for c in context.cookies())
            assert request("/users/me")["status"] == 401
            fresh_csrf = request("/auth/csrf")["body"]["csrfToken"]
            assert (
                request(
                    "/auth/password-resets/confirm",
                    "POST",
                    {"token": reset_token, "newPassword": new_password},
                    fresh_csrf,
                )["status"]
                == 400
            )
            assert (
                request("/auth/login", "POST", {"email": email, "password": password}, fresh_csrf)[
                    "status"
                ]
                == 401
            )
            login = request(
                "/auth/login", "POST", {"email": email, "password": new_password}, fresh_csrf
            )
            assert login["status"] == 200
            if args.practice:
                assert (
                    request("/practice-sessions?status=completed")["body"]["items"][0]
                    == completed["body"]
                )
        if args.password_change:
            current_password = new_password if args.password_reset else password
            changed_password = "changed browser password " + uuid4().hex
            wrong = request(
                "/users/me/password",
                "POST",
                {"currentPassword": "incorrect", "newPassword": changed_password},
                login["body"]["csrfToken"],
            )
            assert wrong["status"] == 403 and wrong["body"]["code"] == "CURRENT_PASSWORD_INVALID"
            changed = request(
                "/users/me/password",
                "POST",
                {"currentPassword": current_password, "newPassword": changed_password},
                login["body"]["csrfToken"],
            )
            assert changed["status"] == 204
            assert not any(c["name"] == "malbom_session" for c in context.cookies())
            assert request("/users/me")["status"] == 401
            fresh_csrf = request("/auth/csrf")["body"]["csrfToken"]
            assert (
                request(
                    "/auth/login",
                    "POST",
                    {"email": email, "password": current_password},
                    fresh_csrf,
                )["status"]
                == 401
            )
            login = request(
                "/auth/login", "POST", {"email": email, "password": changed_password}, fresh_csrf
            )
            assert login["status"] == 200
            if args.practice:
                assert (
                    request("/practice-sessions?status=completed")["body"]["items"][0]
                    == completed["body"]
                )
        if args.account_deletion:
            current_password = (
                changed_password
                if args.password_change
                else (new_password if args.password_reset else password)
            )
            deleted = request(
                "/users/me/deletion",
                "POST",
                {"currentPassword": current_password, "confirmation": "DELETE"},
                login["body"]["csrfToken"],
            )
            assert deleted["status"] == 204
            assert request("/contents")["status"] == 200
            if args.practice:
                assert request("/practice-sessions/" + completed["body"]["id"])["status"] == 401
                assert request("/contents/" + content["id"])["status"] == 200
        else:
            assert (
                request("/auth/logout", "POST", token=login["body"]["csrfToken"])["status"] == 204
            )
        assert request("/users/me")["status"] == 401
        assert not any(c["name"] == "malbom_session" for c in context.cookies())
        assert page.evaluate("localStorage.length") == 0
        browser.close()
    print("PASS: Chrome/Vite/Nginx signup -> SMTP -> verification -> login -> me -> session ended")
    print("PASS: HttpOnly cookie, session/CSRF rotation, session cookie removal, no localStorage")
    if args.account_deletion:
        print(
            "PASS: own account deleted -> cookie removed "
            "-> private history denied -> public content retained"
        )
    if args.password_change:
        print(
            "PASS: current password check -> change -> cookie removal "
            "-> new login -> history retained"
        )
    if args.password_reset:
        print(
            "PASS: reset SMTP -> confirm -> cookie cleared "
            "-> used token/old password rejected -> new login"
        )
    if args.practice:
        print(
            "PASS: practice start -> replay -> reload/recover "
            "-> empty completion 409 -> save/list/detail/replay -> complete -> abandon -> history"
        )


if __name__ == "__main__":
    main()
