"""Exercise the deployed viewer, dynamic TTS and audio retrieval over HTTP."""

import hashlib
import io
import json
import sys
import wave
from urllib.request import Request, urlopen


def check(base):
    with urlopen(base + "/avatar/", timeout=10) as response:
        assert b"text-form" in response.read()
    with urlopen(base + "/avatar/assets/malbom-head.glb", timeout=15) as response:
        assert response.read(4) == b"glTF"
    with urlopen(base + "/vendor/mediapipe/face_landmarker.task", timeout=15) as response:
        model = response.read()
    assert 3_000_000 < len(model) < 5_000_000 and model[2:4] == b"PK"
    hashes = set()
    for text in ["오늘은 날씨가 좋아요.", "우리 함께 천천히 읽어요."]:
        request = Request(
            base + "/api/tts",
            json.dumps({"text": text}).encode(),
            {"Content-Type": "application/json"},
        )
        with urlopen(request, timeout=15) as response:
            result = json.load(response)
        assert result["target"]["text"] == text
        timings = result["phoneTimings"]
        assert timings and [item["phone"] for item in timings] == result["target"]["phones"]
        assert all(0 <= item["start"] < item["end"] <= result["duration"] for item in timings)
        assert all(a["end"] <= b["start"] for a, b in zip(timings, timings[1:], strict=False))
        with urlopen(base + result["audioUrl"], timeout=10) as response:
            data = response.read()
        with wave.open(io.BytesIO(data)) as wav:
            assert wav.getnframes() / wav.getframerate() == result["duration"]
            assert any(wav.readframes(wav.getnframes()))
        hashes.add(hashlib.sha256(data).digest())
        print(f"{text} — {result['duration']:.2f}s, {len(timings)} phones")
    assert len(hashes) == 2


if __name__ == "__main__":
    check(sys.argv[1].rstrip("/"))
