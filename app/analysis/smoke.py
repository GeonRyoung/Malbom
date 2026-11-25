"""Exercise both deployed internal services with synthetic phoneme observations."""

import os

from app.analysis.internal import post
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
    origin = os.environ.get("ANALYSIS_RAG_ORIGIN", "http://rag:8102").rstrip("/")
    reference = post(origin + "/reference", {"question": "표준 발음법 제18항"})
    if [hit["citation"]["doc_id"] for hit in reference["hits"]] != ["KORNORMS-PRON-18"]:
        raise RuntimeError("RAG reference lookup failed")
    print("Phone comparison and cited RAG reference lookup passed")


if __name__ == "__main__":
    main()
