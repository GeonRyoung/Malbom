import hmac
import json
import os
from urllib.request import Request, urlopen

from fastapi import Header, HTTPException


def authenticate(authorization: str = Header(default="")):
    if not os.environ.get("ANALYSIS_SERVICE_KEY") or not hmac.compare_digest(
        authorization, "Bearer " + os.environ["ANALYSIS_SERVICE_KEY"]
    ):
        raise HTTPException(403)


def post(url, body):
    request = Request(
        url,
        data=json.dumps(body, ensure_ascii=False).encode(),
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + os.environ["ANALYSIS_SERVICE_KEY"],
        },
    )
    with urlopen(request, timeout=15) as response:
        return json.load(response)
