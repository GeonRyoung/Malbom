"""Temporary synthetic data only. Never writes into the project's data directory."""

import csv
import json
from pathlib import Path

import numpy as np

from scripts.assessment_features import OPERATION_IDS, SCALAR_NAMES
from scripts.assessment_model import MASKS, POOLS, digest, object_digest
from scripts.link_assessment_labels import link_labels


def write_rows(path, rows):
    path.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")


def make_bundle(root, *, reviewed=True):
    root = Path(root)
    source, output = root / "synthetic_source", root / "synthetic_linked"
    (source / "features").mkdir(parents=True)
    frozen = root / "frozen_ctc"
    frozen.mkdir()
    (frozen / "best.pt").write_bytes(b"synthetic frozen upstream sentinel, not a model")
    identity = {"fixture": "SYNTHETIC_TEST_ONLY", "head_sha256": digest((frozen / "best.pt").read_bytes())}
    feature_id = object_digest(identity)
    meta = {"format": "assessment_segment_features_v1", "identity": identity,
            "feature_bundle_id": feature_id, "feature_dim": 4, "phones": ["<blank>", "aa", "mm"],
            "scalar_names": SCALAR_NAMES, "operation_ids": OPERATION_IDS,
            "synthetic_data": True, "source_run": str(frozen)}
    (source / "meta.json").write_text(json.dumps(meta))
    utterances, events, queue = [], [], []
    for split, sample_count in (("train", 4), ("validation", 2)):
        for number in range(sample_count):
            sample_id, n = f"{split}_synthetic_{number}", 9
            relative = f"features/{sample_id}.npz"
            utterances.append({"id": sample_id, "split": split, "speaker_id": f"{split}_speaker_{number % 2}",
                               "events": n, "feature_file": relative, "duration_sec": 4.0})
            arrays = {key: np.ones(n, dtype=np.bool_) for key in MASKS}
            arrays.update({key: np.zeros((n, 4), np.float32) for key in POOLS})
            arrays.update(scalars=np.zeros((n, len(SCALAR_NAMES)), np.float32),
                          target_ids=np.ones(n, np.int64), predicted_ids=np.ones(n, np.int64),
                          operation_ids=np.zeros(n, np.int64),
                          assessment_targets=np.full(n, -100, np.int64),
                          assessment_loss_mask=np.zeros(n, np.bool_))
            phone_id = number % 2 + 1
            phone = meta["phones"][phone_id]
            arrays["target_ids"][:] = phone_id
            arrays["predicted_ids"][:] = phone_id
            for index in range(n):
                label = ("acceptable" if index % 2 == 0 else "needs_practice") if index < 6 else (
                    "unassessable" if index == 6 else "needs_practice" if index == 7 else "")
                signal = (-2.0 if index % 2 == 0 else 2.0) + number * 0.02
                operation = "deletion" if index == 4 else "insertion" if index == 5 else "match"
                for key in POOLS:
                    arrays[key][index] = signal if key.endswith("mean") else 0.2
                arrays["scalars"][index] = [0.2, 2, 0.4, 4, 0.3, 0.4, 0.2, 0.1, 0.5, 0]
                arrays["operation_ids"][index] = OPERATION_IDS[operation]
                if operation == "deletion":
                    arrays["predicted_ids"][index] = -1
                    for key in ("observed_mask", "score_mask", "competitor_mask", "reference_alignment_mask"):
                        arrays[key][index] = False
                    arrays["observed_mean"][index] = arrays["observed_std"][index] = 0
                if operation == "insertion":
                    arrays["target_ids"][index] = -1
                    arrays["target_mask"][index] = False
                event = {"segment_id": f"{sample_id}:{index:04d}", "sample_id": sample_id, "split": split,
                         "speaker_id": utterances[-1]["speaker_id"], "feature_file": relative,
                         "feature_bundle_id": feature_id, "event_index": index, "operation": operation,
                         "target_phone": None if operation == "insertion" else phone,
                         "predicted_phone": None if operation == "deletion" else phone,
                         "assessment_label": None, "reviewed": False, "assessment_loss_mask": False}
                events.append(event)
                queue.append({"feature_bundle_id": feature_id, "segment_id": event["segment_id"],
                              "sample_id": sample_id, "split": split, "speaker_id": event["speaker_id"],
                              "candidate_operation": operation, "target_phone": event["target_phone"] or "",
                              "predicted_phone": event["predicted_phone"] or "", "assessment_label": label,
                              "reviewed": bool(reviewed and index < 7),
                              "annotator_id": "SYNTHETIC_TEST_FIXTURE" if reviewed and index < 7 else "",
                              "notes": "Synthetic test annotation; not a human judgment"})
            np.savez_compressed(source / relative, **arrays)
    write_rows(source / "utterances.jsonl", utterances)
    write_rows(source / "events.jsonl", events)
    with (source / "review_queue.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(queue[0]))
        writer.writeheader()
        writer.writerows(queue)
    link_labels(source, source / "review_queue.csv", output)
    return output
