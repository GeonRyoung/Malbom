"""Join reviewed CSV annotations to frozen segment features in a new bundle."""

import argparse
import csv
import hashlib
import io
import json
import math
import tempfile
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

from scripts.verify_upstream import ROOT


LABEL_IDS = {"acceptable": 0, "needs_practice": 1}
LABELS = {*LABEL_IDS, "unassessable"}
ERROR_TYPES = {"substitution", "deletion", "insertion", "distortion", "unknown"}
LABEL_ARRAYS = {"assessment_targets", "assessment_loss_mask", "assessment_label_mask",
                "assessment_validation_mask", "assessment_reviewed_mask",
                "reviewed_intervals", "reviewed_interval_mask"}


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def local_file(bundle, relative):
    if Path(relative).is_absolute() or ".." in Path(relative).parts or Path(relative).suffix != ".npz":
        raise ValueError("feature files must be relative NPZ paths inside the bundle")
    path = (bundle / relative).resolve()
    if not path.is_relative_to(bundle.resolve()):
        raise ValueError("feature path escapes the source bundle")
    return path


def parse_reviewed(value):
    normalized = str(value).strip().casefold()
    if normalized in {"true", "1", "yes", "y"}:
        return True
    if normalized in {"", "false", "0", "no", "n"}:
        return False
    raise ValueError("reviewed must be true or false")


def interval(start, end, duration):
    start = str("" if start is None else start).strip()
    end = str("" if end is None else end).strip()
    if not start and not end:
        return None
    if not start or not end:
        raise ValueError("reviewed_start_sec and reviewed_end_sec must be filled together")
    values = float(start), float(end)
    if not all(math.isfinite(value) for value in values) or not 0 <= values[0] < values[1] <= duration:
        raise ValueError("reviewed interval must be finite and inside the utterance")
    return list(values)


def parse_annotations(data, bundle_id, events, utterances):
    reader = csv.DictReader(io.StringIO(data.decode("utf-8-sig"), newline=""))
    fields = reader.fieldnames or []
    required = {"feature_bundle_id", "segment_id", "assessment_label", "reviewed", "annotator_id"}
    if len(fields) != len(set(fields)) or not required <= set(fields):
        raise ValueError("review CSV requires unique identity, label, reviewed and annotator columns")
    annotations = {}
    for line, record in enumerate(reader, start=2):
        if None in record:
            raise ValueError(f"review CSV line {line}: too many columns")
        record = {key:(value or "").strip() for key,value in record.items()}
        if not any(record.values()):
            continue
        try:
            if record["feature_bundle_id"] != bundle_id:
                raise ValueError("feature_bundle_id does not match this feature version")
            key = record["segment_id"]
            if key not in events:
                raise ValueError("segment_id is not present in this feature bundle")
            if key in annotations:
                raise ValueError("duplicate segment_id; supply one adjudicated annotation per event")
            event = events[key]
            fixed = {"sample_id":event["sample_id"], "split":event["split"],
                     "speaker_id":event["speaker_id"], "candidate_operation":event["operation"],
                     "target_phone":event["target_phone"], "predicted_phone":event["predicted_phone"]}
            if any(column in record and record[column] != (value or "") for column,value in fixed.items()):
                raise ValueError("sample/split/speaker/phone identity changed in the review CSV")
            label = record["assessment_label"].casefold() or None
            if label is not None and label not in LABELS:
                raise ValueError("assessment_label must be acceptable, needs_practice, or unassessable")
            reviewed = parse_reviewed(record["reviewed"])
            annotator = record["annotator_id"]
            if reviewed and (label is None or not annotator):
                raise ValueError("reviewed annotations require both an assessment_label and annotator_id")
            error_type = record.get("error_type", "").casefold() or None
            if error_type is not None and error_type not in ERROR_TYPES:
                raise ValueError("unsupported error_type")
            bounds = interval(record.get("reviewed_start_sec"), record.get("reviewed_end_sec"),
                              utterances[event["sample_id"]]["duration_sec"])
            annotations[key] = {"segment_id":key, "assessment_label":label, "reviewed":reviewed,
                                "annotator_id":annotator or None, "reviewed_interval":bounds,
                                "error_type":error_type, "notes":record.get("notes", ""), "csv_line":line}
        except (ValueError, TypeError) as error:
            raise ValueError(f"review CSV line {line}: {error}") from error
    return annotations


def event_label(event):
    if type(event.get("reviewed", False)) is not bool:
        raise ValueError("source reviewed state must be a JSON boolean")
    if not event.get("reviewed", False):
        return None
    label = event.get("assessment_label")
    if label not in LABELS or not event.get("annotator_id") or event.get("assessment_label_source") != "human_reviewed":
        raise ValueError("existing reviewed event lacks valid human annotation provenance")
    return label


def link_labels(bundle, reviews, output):
    bundle, reviews, output = Path(bundle), Path(reviews), Path(output)
    if output.exists():
        raise FileExistsError("output already exists; use a new version directory to preserve review history")
    meta_bytes = (bundle / "meta.json").read_bytes()
    meta = json.loads(meta_bytes)
    if meta["format"] != "assessment_segment_features_v1":
        raise ValueError("unsupported assessment feature format")
    expected_id = hashlib.sha256(json.dumps(meta["identity"], sort_keys=True).encode()).hexdigest()
    if meta["feature_bundle_id"] != expected_id:
        raise ValueError("source feature identity does not match its bundle ID")
    utterance_bytes = (bundle / "utterances.jsonl").read_bytes()
    utterances_list = [json.loads(line) for line in utterance_bytes.decode("utf-8").splitlines() if line.strip()]
    utterances = {row["id"]:row for row in utterances_list}
    event_bytes = (bundle / "events.jsonl").read_bytes()
    events_list = [json.loads(line) for line in event_bytes.decode("utf-8").splitlines() if line.strip()]
    events = {row["segment_id"]:row for row in events_list}
    if (not utterances or not events or len(utterances) != len(utterances_list) or len(events) != len(events_list)
            or len({row["feature_file"] for row in utterances_list}) != len(utterances_list)):
        raise ValueError("duplicate source utterance or segment IDs")
    if any(not math.isfinite(row["duration_sec"]) or row["duration_sec"] <= 0 for row in utterances_list):
        raise ValueError("source utterance durations must be finite and positive")
    owners = {}
    by_sample = defaultdict(list)
    for event in events_list:
        sample = utterances.get(event["sample_id"])
        if (sample is None or event["split"] not in {"train", "validation"}
                or event["split"] != sample["split"] or event["speaker_id"] != sample["speaker_id"]
                or event["feature_file"] != sample["feature_file"]
                or event["feature_bundle_id"] != expected_id):
            raise ValueError("invalid source event identity or split")
        if not event["speaker_id"] or owners.setdefault(event["speaker_id"],event["split"]) != event["split"]:
            raise ValueError("speaker crosses assessment train/validation splits")
        event_label(event)
        by_sample[event["sample_id"]].append(event)
    if set(by_sample) != set(utterances):
        raise ValueError("source utterances and events differ")
    original_labels = {event["segment_id"]:event_label(event) for event in events_list}
    review_bytes = reviews.read_bytes()
    annotations = parse_annotations(review_bytes, expected_id, events, utterances)
    review_hash = hashlib.sha256(review_bytes).hexdigest()
    changed, preserved = [], 0
    for key, annotation in annotations.items():
        event = events[key]
        if annotation["reviewed"]:
            old = event.get("assessment_label")
            if event.get("reviewed") and old != annotation["assessment_label"]:
                changed.append({"segment_id":key,"previous_label":old,"new_label":annotation["assessment_label"]})
            event.update(assessment_label=annotation["assessment_label"], reviewed=True,
                         annotator_id=annotation["annotator_id"], assessment_label_source="human_reviewed",
                         reviewed_interval=annotation["reviewed_interval"] or event.get("reviewed_interval"),
                         reviewed_error_type=annotation["error_type"], review_notes=annotation["notes"],
                         review_source_sha256=review_hash, review_csv_line=annotation["csv_line"])
        elif event.get("reviewed"):
            preserved += 1
        else:
            event["draft_assessment_label"] = annotation["assessment_label"]
    counts = {split:Counter() for split in ("train", "validation")}
    reviewed_counts = Counter()
    feature_hashes = {}
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent, prefix=".assessment-labels-") as temporary:
        directory = Path(temporary) / "bundle"
        (directory / "features").mkdir(parents=True)
        for sample in utterances_list:
            rows = sorted(by_sample[sample["id"]], key=lambda row:row["event_index"])
            if [row["event_index"] for row in rows] != list(range(sample["events"])):
                raise ValueError("source event indices are incomplete or duplicated")
            source = local_file(bundle, sample["feature_file"])
            source_bytes = source.read_bytes()
            feature_hashes[sample["id"]] = hashlib.sha256(source_bytes).hexdigest()
            with np.load(io.BytesIO(source_bytes), allow_pickle=False) as archive:
                arrays = {key:archive[key] for key in archive.files}
            length = len(rows)
            if (arrays["observed_mean"].shape != (length,meta["feature_dim"])
                    or any(value.ndim < 1 or len(value) != length or value.dtype.kind == "O"
                           for value in arrays.values())
                    or any(not np.isfinite(value).all() for value in arrays.values() if value.dtype.kind == "f")):
                raise ValueError("source numeric features do not match event indices")
            expected_targets = [LABEL_IDS.get(original_labels[row["segment_id"]],-100) for row in rows]
            expected_loss = [row["split"] == "train" and original_labels[row["segment_id"]] in LABEL_IDS for row in rows]
            if not np.array_equal(arrays["assessment_targets"], expected_targets) or not np.array_equal(
                    arrays["assessment_loss_mask"], expected_loss):
                raise ValueError("source labels and masks lack matching reviewed event records")
            arrays.update(assessment_targets=np.full(length,-100,np.int64),
                          assessment_loss_mask=np.zeros(length,np.bool_),
                          assessment_label_mask=np.zeros(length,np.bool_),
                          assessment_validation_mask=np.zeros(length,np.bool_),
                          assessment_reviewed_mask=np.zeros(length,np.bool_),
                          reviewed_intervals=np.full((length,2),-1,np.float32),
                          reviewed_interval_mask=np.zeros(length,np.bool_))
            for index,event in enumerate(rows):
                label = event_label(event)
                binary = label in LABEL_IDS
                arrays["assessment_targets"][index] = LABEL_IDS.get(label,-100)
                arrays["assessment_reviewed_mask"][index] = label is not None
                arrays["assessment_label_mask"][index] = binary
                arrays["assessment_loss_mask"][index] = binary and event["split"] == "train"
                arrays["assessment_validation_mask"][index] = binary and event["split"] == "validation"
                bounds = event.get("reviewed_interval") if label else None
                if bounds is not None:
                    validated = interval(str(bounds[0]),str(bounds[1]),sample["duration_sec"])
                    arrays["reviewed_intervals"][index] = validated
                    arrays["reviewed_interval_mask"][index] = True
                event["assessment_loss_mask"] = bool(arrays["assessment_loss_mask"][index])
                event["assessment_validation_mask"] = bool(arrays["assessment_validation_mask"][index])
                if label is not None:
                    reviewed_counts[f"{event['split']}/{label}"] += 1
                    if binary:
                        counts[event["split"]][label] += 1
            target = directory / sample["feature_file"]
            target.parent.mkdir(parents=True, exist_ok=True)
            np.savez_compressed(target, **arrays)
        for name,rows in (("events.jsonl",events_list),("utterances.jsonl",utterances_list),
                          ("annotations.jsonl",list(annotations.values())),("label_changes.jsonl",changed)):
            with (directory / name).open("w",encoding="utf-8") as stream:
                for row in rows:
                    stream.write(json.dumps(row,ensure_ascii=False,allow_nan=False)+"\n")
        (directory / "review_queue.csv").write_bytes(review_bytes)
        label_identity = {"format":"assessment_labels_v1", "feature_bundle_id":expected_id,
                          "source_meta_sha256":hashlib.sha256(meta_bytes).hexdigest(),
                          "source_events_sha256":hashlib.sha256(event_bytes).hexdigest(),
                          "source_utterances_sha256":hashlib.sha256(utterance_bytes).hexdigest(),
                          "source_feature_sha256":feature_hashes,"review_source_sha256":review_hash}
        label_bundle_id = hashlib.sha256(json.dumps(label_identity,sort_keys=True).encode()).hexdigest()
        blockers = [f"missing_reviewed_{split}_{label}" for split in ("train","validation")
                    for label in LABEL_IDS if not counts[split][label]]
        linked = sum(1 for annotation in annotations.values() if annotation["reviewed"])
        report = {"source_feature_bundle_id":expected_id,"label_bundle_id":label_bundle_id,
                  "review_csv_rows":len(annotations),"linked_reviewed_annotations":linked,
                  "pending_csv_rows":len(annotations)-linked,
                  "reviewed_assessment_labels":sum(reviewed_counts.values()),
                  "reviewed_counts":dict(reviewed_counts),"binary_class_counts":{key:dict(value) for key,value in counts.items()},
                  "training_loss_events":sum(counts["train"].values()),
                  "validation_metric_events":sum(counts["validation"].values()),
                  "unreviewed_events":len(events)-sum(reviewed_counts.values()),
                  "preserved_existing_labels":preserved,"updated_reviewed_labels":len(changed),
                  "assessment_training_ready":not blockers,"training_blockers":blockers,
                  "pooling_intervals_changed":False,"ctc_and_context_features_preserved":True}
        updated_meta = {**meta,"label_merge_format":"assessment_labels_v1","label_bundle_id":label_bundle_id,
                        "label_identity":label_identity,"assessment_label_ids":LABEL_IDS,
                        "reviewed_assessment_labels":report["reviewed_assessment_labels"],
                        "review_queue_rows":len(annotations),
                        "assessment_training_ready":report["assessment_training_ready"],
                        "label_merge_report":"label_merge_report.json",
                        "mask_counts":{**meta.get("mask_counts",{}),
                                       "assessment_loss_enabled":report["training_loss_events"],
                                       "assessment_validation_enabled":report["validation_metric_events"]}}
        write_json(directory/"meta.json",updated_meta)
        write_json(directory/"label_merge_report.json",report)
        directory.rename(output)
    return {**report,"output":str(output)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle",type=Path,default=ROOT/"data/assessment_features_pilot")
    parser.add_argument("--reviews",type=Path)
    parser.add_argument("--output",type=Path,default=ROOT/"data/assessment_features_labeled_pilot")
    args = parser.parse_args()
    result = link_labels(args.bundle,args.reviews or args.bundle/"review_queue.csv",args.output)
    print(json.dumps(result,ensure_ascii=False,indent=2))


if __name__ == "__main__":
    main()
