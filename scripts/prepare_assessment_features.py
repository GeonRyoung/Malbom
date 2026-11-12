"""Export real train/validation AV segment features and an unlabeled review queue."""

import argparse
import csv
import hashlib
import json
import tempfile
import time
from collections import Counter, defaultdict, deque
from pathlib import Path

import numpy as np
import torch

from scripts.assessment_features import OPERATION_IDS, SCALAR_NAMES, extract_segment_features
from scripts.check_checkpoint import sha256
from scripts.phone_recognition import DEFAULT_RUN, PhoneRecognizer
from scripts.train_phone_ctc import read_dataset
from scripts.verify_upstream import ROOT


def choose_review_queue(events, per_operation=8):
    if per_operation < 1:
        raise ValueError("review quota must be positive")
    groups = defaultdict(lambda: defaultdict(deque))
    for event in events:
        groups[event["split"], event["operation"]][event["speaker_id"]].append(event)
    result = []
    for key in sorted(groups):
        speakers = groups[key]
        queue = deque(sorted(speakers))
        selected = 0
        while queue and selected < per_operation:
            speaker = queue.popleft()
            result.append(speakers[speaker].popleft())
            selected += 1
            if speakers[speaker]:
                queue.append(speaker)
    return result


def prepare(args):
    if args.output.exists():
        raise FileExistsError(f"assessment bundle already exists; use it or select a new output: {args.output}")
    if min(args.train_limit, args.validation_limit) < 0 or min(args.threads, args.review_per_operation) < 1:
        raise ValueError("limits must be nonnegative and threads positive")
    lab = PhoneRecognizer(run_dir=args.run_dir, device=args.device, threads=args.threads)
    splits, labels, feature_meta = read_dataset(args.bundle, args.features)
    if (lab.summary["feature_mode"] != "av" or feature_meta["mode"] != "av"
            or labels["phones"] != lab.phones):
        raise ValueError("trained AV head and assessment phoneme inventory do not match")
    for key in ("manifest_sha256", "checkpoint_sha256", "config_sha256", "feature_dim"):
        if lab.config["features"][key] != feature_meta[key]:
            raise ValueError(f"trained head and feature cache differ: {key}")
    selected = []
    for split, limit in (("train", args.train_limit), ("validation", args.validation_limit)):
        if limit and limit > len(splits[split]):
            raise ValueError(f"{split}: requested more utterances than available")
        selected.extend(splits[split][:limit] if limit else splits[split])
    if any(row["split"] not in {"train", "validation"} for row in selected):
        raise ValueError("assessment preparation must preserve train/validation separation")
    head_hash = sha256(args.run_dir / "best.pt")
    feature_hashes = {row["id"]: sha256(args.features / f"{row['id']}.npy") for row in selected}
    identity = {"format": "assessment_segment_features_v1", "head_sha256": head_hash,
                "source_manifest_sha256": feature_meta["manifest_sha256"],
                "source_feature_meta_sha256": sha256(args.features / "meta.json"),
                "selected_feature_sha256": feature_hashes,
                "scalar_names": SCALAR_NAMES, "pooling": "ctc_activation_and_playback_context_mean_std"}
    bundle_id = hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    lab.load_head()
    total_events = Counter()
    mask_counts = Counter()
    queue_candidates = defaultdict(lambda: defaultdict(list))
    started = time.perf_counter()
    with tempfile.TemporaryDirectory(dir=args.output.parent, prefix=".assessment-features-") as temporary:
        directory = Path(temporary) / "bundle"
        (directory / "features").mkdir(parents=True)
        with (directory / "utterances.jsonl").open("w", encoding="utf-8") as utterances, (
                directory / "events.jsonl").open("w", encoding="utf-8") as events:
            for index, row in enumerate(selected, start=1):
                matrix = np.load(args.features / f"{row['id']}.npy", allow_pickle=False)
                duration = row["audio_samples"] / row["audio_sample_rate"]
                sample = {"id": row["id"], "text": row["text"], "split": row["split"],
                          "speaker_id": row["speaker_id"], "duration_sec": duration}
                reference = {"text": row["text"], "phones": row["phones"],
                             "label_source": row["phone_label_source"]}
                result = lab.result(torch.from_numpy(matrix), sample, reference, time.perf_counter())
                with torch.inference_mode():
                    # The cached-feature head is deterministic and frozen. A second
                    # small head call retains the web result's exact alignment contract.
                    log_probs = lab.head(torch.from_numpy(matrix).to(lab.device)).log_softmax(-1).cpu().numpy()
                arrays, metadata = extract_segment_features(matrix, log_probs, result, labels["phones"])
                relative = f"features/{row['id']}.npz"
                np.savez_compressed(directory / relative, **arrays)
                utterance = {**sample, "feature_file": relative, "events": len(metadata),
                             "audio_path": row["audio_path"], "mouth_frames_path": row["mouth_frames_path"],
                             "source_feature_sha256": feature_hashes[row["id"]],
                             "phone_label_source": row["phone_label_source"],
                             "per_against_weak_reference": result["comparison"]["per"]}
                utterances.write(json.dumps(utterance, ensure_ascii=False) + "\n")
                for event in metadata:
                    entry = {**event, "segment_id": f"{row['id']}:{event['event_index']:04d}",
                             "feature_bundle_id": bundle_id, "sample_id": row["id"],
                             "split": row["split"], "speaker_id": row["speaker_id"],
                             "text": row["text"], "feature_file": relative,
                             "audio_path": row["audio_path"], "phone_label_source": row["phone_label_source"]}
                    events.write(json.dumps(entry, ensure_ascii=False) + "\n")
                    total_events[f"{row['split']}/{event['operation']}"] += 1
                    bucket = queue_candidates[row["split"],event["operation"]][row["speaker_id"]]
                    if len(bucket) < args.review_per_operation:
                        bucket.append(entry)
                mask_counts["observed_available"] += int(arrays["observed_mask"].sum())
                mask_counts["missing_observation"] += int((~arrays["observed_mask"]).sum())
                mask_counts["missing_target"] += int((~arrays["target_mask"]).sum())
                mask_counts["assessment_loss_enabled"] += int(arrays["assessment_loss_mask"].sum())
                if index % 8 == 0 or index == len(selected):
                    print(f"Assessment features {index}/{len(selected)} utterances", flush=True)
        queue = choose_review_queue([event for speakers in queue_candidates.values()
                                     for events in speakers.values() for event in events], args.review_per_operation)
        columns = ["feature_bundle_id", "segment_id", "sample_id", "split", "speaker_id", "text", "audio_path",
                   "candidate_operation", "target_phone", "predicted_phone", "proposed_start_sec",
                   "proposed_end_sec", "context_start_sec", "context_end_sec", "assessment_label",
                   "reviewed", "annotator_id", "reviewed_start_sec", "reviewed_end_sec", "error_type", "notes"]
        with (directory / "review_queue.csv").open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=columns)
            writer.writeheader()
            for event in queue:
                record = {key:event[key] for key in columns if key in event}
                record.update(candidate_operation=event["operation"], proposed_start_sec=event["start_sec"],
                              proposed_end_sec=event["end_sec"], context_start_sec=event["playback"]["start_sec"],
                              context_end_sec=event["playback"]["end_sec"], assessment_label="", reviewed=False)
                writer.writerow(record)
        if sha256(args.run_dir / "best.pt") != head_hash:
            raise ValueError("the frozen head changed during segment extraction")
        meta = {"format": identity["format"], "feature_bundle_id": bundle_id,
                "identity": identity, "source_bundle": str(args.bundle), "source_features": str(args.features),
                "source_run": str(args.run_dir), "selected_epoch": lab.summary["best_epoch"],
                "device": str(lab.device), "feature_dim": feature_meta["feature_dim"],
                "scalar_names": SCALAR_NAMES, "operation_ids": OPERATION_IDS, "phones": labels["phones"],
                "missing_phone_id": -1, "unlabeled_assessment_target": -100,
                "counts": dict(Counter(row["split"] for row in selected)),
                "speakers": {split:len({r["speaker_id"] for r in selected if r["split"]==split})
                             for split in ("train", "validation")},
                "event_counts": dict(total_events), "mask_counts": dict(mask_counts),
                "review_queue_rows": len(queue), "reviewed_assessment_labels": 0,
                "assessment_training_ready": False, "boundary_status": "estimated_unvalidated",
                "representation": "frozen_olkavs_av_contextual",
                "observed_pool": "nonblank CTC activation frames; not reviewed full-phone boundaries",
                "context_pool": "playback context; may include neighbors; not a deletion phone interval",
                "std_ddof": 0, "elapsed_seconds": time.perf_counter()-started}
        (directory / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
        directory.rename(args.output)
    return {key:value for key,value in meta.items() if key not in {"identity", "phones"}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, default=ROOT/"data/phone_av_full")
    parser.add_argument("--features", type=Path, default=ROOT/"data/phone_av_features_full")
    parser.add_argument("--run-dir", type=Path, default=DEFAULT_RUN)
    parser.add_argument("--output", type=Path, default=ROOT/"data/assessment_features_pilot")
    parser.add_argument("--train-limit", type=int, default=128, help="0 selects all train utterances")
    parser.add_argument("--validation-limit", type=int, default=32, help="0 selects all validation utterances")
    parser.add_argument("--review-per-operation", type=int, default=8)
    parser.add_argument("--device", choices=("auto", "cpu", "cuda"), default="cpu")
    parser.add_argument("--threads", type=int, default=4)
    print(json.dumps(prepare(parser.parse_args()), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
