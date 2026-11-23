"""Construct comparison sentences from aligned phones. Optional local constrained decoding."""

import json
import os
from http.client import HTTPException
from urllib.request import Request, urlopen

from app.analysis.feedback import PHONE
from app.analysis.pronunciation import PHONES


def phone_name(index):
    if type(index) is int and 0 < index < len(PHONES):
        return PHONE.get(PHONES[index])
    return None


def phrases(segment):
    target = phone_name(segment.get("targetPhoneId"))
    observed = phone_name(segment.get("observedPhoneId"))
    match segment.get("operation"):
        case "substitution" if target and observed and target != observed:
            return [
                f"목표 소리 ‘{target}’ 자리에 ‘{observed}’ 소리가 인식됐어요.",
                f"이 구간의 목표는 ‘{target}’이고 인식된 소리는 ‘{observed}’예요.",
            ]
        case "deletion" if target and segment.get("observedPhoneId") is None:
            return [
                f"목표 소리 ‘{target}’에 대응하는 음소가 인식되지 않았어요.",
                f"이 구간에서 ‘{target}’ 소리를 확인하기 어려웠어요.",
            ]
        case "insertion" if observed and segment.get("targetPhoneId") is None:
            return [
                f"목표 음소열에 없는 ‘{observed}’ 소리가 추가로 인식됐어요.",
                f"이 구간에 ‘{observed}’ 소리가 한 번 더 인식됐어요.",
            ]
        case _:
            return []


def select_wording(candidates):
    """Only a sentence already validated against this segment may leave this function."""
    model = os.getenv("EXPLANATION_MODEL")
    if not model or not candidates:
        return {}, "comparison"
    options = {sid: forms for sid, forms in candidates.items()}
    schema = {
        "type": "object",
        "additionalProperties": False,
        "required": list(options),
        "properties": {sid: {"type": "string", "enum": forms} for sid, forms in options.items()},
    }
    payload = {
        "model": model,
        "stream": False,
        "think": False,
        "format": schema,
        "options": {"temperature": 0},
        "messages": [
            {
                "role": "system",
                "content": "각 구간에서 보호자가 이해하기 쉬운 한국어 문장 하나를 고르세요.",
            },
            {"role": "user", "content": json.dumps(options, ensure_ascii=False)},
        ],
    }
    try:
        request = Request(
            "http://ollama:11434/api/chat",
            data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json"},
        )
        with urlopen(request, timeout=4) as response:
            result = json.loads(response.read(131072))
        proposed = json.loads(result["message"]["content"])
        if not result.get("done") or not isinstance(proposed, dict):
            raise ValueError("Incomplete explanation")
        return {
            sid: text for sid, text in proposed.items() if sid in options and text in options[sid]
        }, "local_model"
    except (OSError, HTTPException, ValueError, KeyError, TypeError):
        return {}, "comparison"
