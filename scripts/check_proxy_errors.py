"""Check isolated Nginx errors with the upstream stopped (no live-server requests)."""

import argparse
import json
import urllib.error
import urllib.request
from urllib.parse import urlsplit
from uuid import UUID


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", required=True)
    args = parser.parse_args()
    parts = urlsplit(args.base_url)
    if parts.scheme != "http" or parts.hostname not in {"127.0.0.1", "localhost", "::1"}:
        parser.error("Only isolated localhost endpoints are allowed")
    for path, data, status, code, instance in [
        ("/api/v1/health", None, 503, "SERVICE_UNAVAILABLE", "/api/v1/health"),
        ("/api/v1/%22probe", None, 503, "SERVICE_UNAVAILABLE", "/api/"),
        ("/api/v1/%5Cprobe", None, 503, "SERVICE_UNAVAILABLE", "/api/"),
        ("/api/v1/%22probe", b"x" * (1024 * 1024 + 1), 413, "PAYLOAD_TOO_LARGE", "/api/"),
    ]:
        request = urllib.request.Request(args.base_url.rstrip("/") + path, data=data)
        try:
            urllib.request.urlopen(request, timeout=10).close()
        except urllib.error.HTTPError as response:
            body = json.load(response)
            assert response.code == body["status"] == status
            assert body["code"] == code and body["instance"] == instance
            assert response.headers.get_content_type() == "application/problem+json"
            assert response.headers["Cache-Control"] == "no-store"
            assert response.headers["X-Request-ID"] == body["requestId"]
            assert UUID(body["requestId"]).version == 4
        else:
            raise AssertionError("Expected upstream error; stop the disposable API first")
    print("Proxy errors passed: valid JSON, safe paths, body limit, no-store and request IDs")


if __name__ == "__main__":
    main()
