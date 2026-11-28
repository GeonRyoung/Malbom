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
    # 국물 has target [궁물]; the synthetic observation retains the oral stop.
    payload["observations"] = [
        {"phoneId": pid, "startMs": i * 100, "endMs": (i + 1) * 100, "confidence": 0.95}
        for i, pid in enumerate([1, 32, 40, 7, 32, 43])
    ]
    context_result = assess({"practiceText": "국물", "contentRevision": 1}, payload)
    if not any("malbom:pronunciation:18" in s["evidenceIds"] for s in context_result["segments"]):
        raise RuntimeError("Contextual RAG lookup failed for 국물")
    origin = os.environ.get("ANALYSIS_RAG_ORIGIN", "http://rag:8102").rstrip("/")
    if expected := os.environ.get("EXPECTED_CODA_NOTES"):
        query = {
            "rule_ids": [],
            "context": {
                "text": "밥",
                "target": ["p0", "aa", "pf"],
                "prediction": ["p0", "aa"],
                "events": [
                    {
                        "segment_id": "s2",
                        "operation": "deletion",
                        "reference_index": 2,
                        "predicted_index": None,
                        "char_start": 0,
                    }
                ],
            },
        }
        hits = post(origin + "/evidence", query).get("s2", [])
        article = "8-coda-stop" if expected == "1" else "8"
        if [hit["chunk_id"] for hit in hits] != [f"malbom:pronunciation:{article}"]:
            raise RuntimeError("Deployed RAG returned unexpected coda-stop evidence")
        print(f"Verified deployed RAG coda-stop evidence: {article}")
    reference = post(origin + "/reference", {"question": "무지개는 어떻게 읽어요?"})
    if reference["status"] != "answer" or not any(
        "ParaWordNo=15401" in hit["citation"]["url"] for hit in reference["hits"]
    ):
        raise RuntimeError("Public dictionary lookup failed for 무지개")
    print("Phone comparison and cited RAG reference lookup passed")


if __name__ == "__main__":
    main()
