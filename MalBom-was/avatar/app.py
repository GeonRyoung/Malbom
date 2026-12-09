"""MakeHuman viewer and on-demand Korean speech for the development WAS."""

import io
import secrets
import subprocess
import wave
from collections import OrderedDict
from pathlib import Path
from threading import Lock

from alignment import SOUNDS, align_phone_times
from flask import Flask, jsonify, request, send_file, send_from_directory
from server.words import build_target

app = Flask(__name__, static_folder=None)
app.config["MAX_CONTENT_LENGTH"] = 8192
PUBLIC = Path(__file__).parent / "web"
audio_cache = OrderedDict()
cache_lock = Lock()


def render_speech(target):
    result = subprocess.run(
        ["/usr/local/bin/ko-speech"],
        input=target["text"].encode(),
        capture_output=True,
        check=True,
        timeout=15,
    )
    events = []
    rate = 0
    for line in result.stderr.decode("utf-8", errors="replace").splitlines():
        fields = line.split("\t")
        if fields[0] == "rate":
            rate = int(fields[1])
        elif fields[0] == "phone":
            events.append((int(fields[1]) / 1000, fields[2]))
    if not rate or not result.stdout:
        raise RuntimeError("Empty speech output")
    duration = len(result.stdout) / (2 * rate)
    groups = []
    for (start, raw), (end, _) in zip(events, [*events[1:], (duration, "")], strict=False):
        end = min(end, duration)
        if raw.strip() and end > start:
            ipa = raw.replace("ː", "").replace("͡", "")
            groups.append({"start": start, "end": end, "raw": raw, "phone": SOUNDS.get(ipa)})
    if not groups:
        raise RuntimeError("Missing phoneme events")
    timings = align_phone_times(target["phones"], groups)
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        wav.writeframes(result.stdout)
    token = secrets.token_hex(16)
    with cache_lock:
        audio_cache[token] = buffer.getvalue()
        if len(audio_cache) > 64:
            audio_cache.popitem(last=False)
    return dict(
        target=target,
        duration=duration,
        audioUrl=f"/api/tts/audio/{token}.wav",
        phoneTimings=timings,
        voice="eSpeak NG · 한국어",
        timingSource="espeak-ng-phoneme",
        inferredPhones=sum(p["inferred"] for p in timings),
    )


@app.post("/api/tts")
def tts():
    data = request.get_json(silent=True)
    text = data.get("text") if isinstance(data, dict) else None
    if not isinstance(text, str) or not 1 <= len(text.strip()) <= 80 or "\x00" in text:
        return jsonify(message="한글 문장을 1~80자로 입력해 주세요."), 422
    try:
        target = build_target(text.strip())
    except ValueError as exc:
        return jsonify(message=str(exc)), 422
    try:
        return jsonify(render_speech(target))
    except (RuntimeError, ValueError, subprocess.SubprocessError):
        app.logger.exception("Speech synthesis failed")
        return jsonify(message="음성과 입모양 시간표를 생성하지 못했습니다."), 503


@app.get("/api/tts/audio/<token>.wav")
def audio(token):
    with cache_lock:
        content = audio_cache.get(token)
    if content is None:
        return jsonify(message="음성이 만료됐습니다. 문장을 다시 요청해 주세요."), 404
    response = send_file(io.BytesIO(content), mimetype="audio/wav", conditional=True)
    response.headers["Cache-Control"] = "private, max-age=300"
    return response


@app.get("/avatar/")
def viewer():
    return send_from_directory(PUBLIC / "avatar", "index.html")


@app.get('/<any(avatar,vendor,"avatar-licenses"):folder>/<path:filename>')
def asset(folder, filename):
    return send_from_directory(PUBLIC / folder, filename)
