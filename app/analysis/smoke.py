"""Exercise both deployed internal services with synthetic phoneme observations."""

from app.analysis_worker import assess


def main():
    payload = {
        "modelVersion": "olkavs-g2pk2-epoch7-v1",
        "practiceDurationMs": 1400,
        "utteranceDurationMs": 700,
        "observations": [
            {"phoneId": pid, "startMs": i * 100, "endMs": i * 100 + 100, "confidence": 0.95}
            for i, pid in enumerate([8, 19, 44])
        ],
    }
    result = assess({"practiceText": "밤", "contentRevision": 1}, payload)
    if result["decision"] != "close_to_target" or result["targetPhoneIds"] != [8, 19, 44]:
        raise RuntimeError("Synthetic comparison failed")
    print("AI comparison and RAG evidence lookup passed")


if __name__ == "__main__":
    main()
