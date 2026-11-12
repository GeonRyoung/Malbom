"""A small supervised baseline on frozen AV segment features and human labels."""

import hashlib
import io
import json
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
import torch
from torch import nn

from scripts.assessment_features import OPERATION_IDS, SCALAR_NAMES
from scripts.link_assessment_labels import LABEL_IDS, event_label, local_file, parse_annotations


POOLS = ("observed_mean", "observed_std", "context_mean", "context_std")
MASKS = ("observed_mask", "target_mask", "context_mask", "score_mask",
         "competitor_mask", "reference_alignment_mask")
MODEL_FORMAT = "assessment_classifier_v1"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def object_digest(value):
    return digest(json.dumps(value, sort_keys=True).encode())


def feature_matrix(arrays, meta):
    """Explicit input allowlist excludes all human labels, notes and reviewed times."""
    if arrays["observed_mean"].ndim != 2:
        raise ValueError("segment vectors must be matrices")
    n, dimension = arrays["observed_mean"].shape
    if dimension != meta["feature_dim"] or any(arrays[key].shape != (n, dimension) for key in POOLS):
        raise ValueError("segment vector dimensions disagree with metadata")
    for key in MASKS:
        if arrays[key].shape != (n,) or arrays[key].dtype != np.bool_:
            raise ValueError(f"invalid boolean feature mask: {key}")
    if arrays["scalars"].shape != (n, len(SCALAR_NAMES)):
        raise ValueError("scalar feature columns disagree with metadata")
    parts = [arrays[key] * arrays["observed_mask" if key.startswith("observed") else "context_mask"][:, None]
             for key in POOLS]
    scalars = arrays["scalars"].copy()
    scalar_masks = ["observed_mask", "observed_mask", "context_mask", "context_mask",
                    "score_mask", "score_mask", "competitor_mask", "competitor_mask",
                    "score_mask", "reference_alignment_mask"]
    for index, key in enumerate(scalar_masks):
        scalars[:, index] *= arrays[key]
    scalars[:, 4] *= arrays["target_mask"]
    scalars[:, 7] *= arrays["target_mask"]
    parts.extend([scalars, np.stack([arrays[key] for key in MASKS], axis=1)])
    phones = meta["phones"]
    for key, mask in (("target_ids", "target_mask"), ("predicted_ids", "observed_mask")):
        ids = arrays[key]
        if (ids.shape != (n,) or ids.dtype.kind not in "iu" or np.any((ids != -1) & ((ids <= 0) | (ids >= len(phones))))
                or not np.array_equal(ids >= 0, arrays[mask])):
            raise ValueError(f"invalid phoneme IDs or missing-phone mask: {key}")
        encoded = np.zeros((n, len(phones)), np.float32)
        available = ids >= 0
        encoded[np.flatnonzero(available), ids[available]] = 1
        parts.append(encoded)
    operations = arrays["operation_ids"]
    if operations.shape != (n,) or operations.dtype.kind not in "iu" or np.any((operations < 0) | (operations >= 4)):
        raise ValueError("invalid candidate operation IDs")
    parts.append(np.eye(4, dtype=np.float32)[operations])
    matrix = np.concatenate(parts, axis=1).astype(np.float32)
    if not np.isfinite(matrix).all():
        raise ValueError("non-finite classifier inputs")
    return matrix


def input_schema(meta):
    return {key: meta[key] for key in ("feature_dim", "phones", "scalar_names", "operation_ids")}


def load_bundle(directory):
    """Validate immutable linked labels before creating an optimizer or W&B run."""
    directory = Path(directory)
    blobs = {name: (directory / name).read_bytes() for name in
             ("meta.json", "utterances.jsonl", "events.jsonl", "review_queue.csv")}
    meta = json.loads(blobs["meta.json"])
    if (meta.get("format") != "assessment_segment_features_v1"
            or meta.get("label_merge_format") != "assessment_labels_v1"
            or meta.get("assessment_label_ids") != LABEL_IDS):
        raise ValueError("use a versioned bundle produced by scripts.link_assessment_labels")
    if (meta["feature_bundle_id"] != object_digest(meta["identity"])
            or meta["label_bundle_id"] != object_digest(meta["label_identity"])
            or meta["label_identity"]["feature_bundle_id"] != meta["feature_bundle_id"]
            or meta["label_identity"]["review_source_sha256"] != digest(blobs["review_queue.csv"])
            or meta["label_identity"]["source_utterances_sha256"] != digest(blobs["utterances.jsonl"])):
        raise ValueError("feature/label identity or linked CSV changed; link a new version")
    phones = meta["phones"]
    if (not phones or phones[0] != "<blank>" or len(set(phones)) != len(phones)
            or meta["scalar_names"] != SCALAR_NAMES or meta["operation_ids"] != OPERATION_IDS
            or type(meta["feature_dim"]) is not int or meta["feature_dim"] < 1):
        raise ValueError("unsupported assessment input schema")
    utterances = [json.loads(line) for line in blobs["utterances.jsonl"].decode().splitlines() if line.strip()]
    events = [json.loads(line) for line in blobs["events.jsonl"].decode().splitlines() if line.strip()]
    samples = {row["id"]: row for row in utterances}
    if (not samples or len(samples) != len(utterances) or len({row["segment_id"] for row in events}) != len(events)
            or len({row["feature_file"] for row in utterances}) != len(utterances)):
        raise ValueError("empty or duplicate assessment sample/event IDs")
    grouped, owners = defaultdict(list), {}
    for event in events:
        sample = samples.get(event["sample_id"])
        if (sample is None or event["split"] not in {"train", "validation"}
                or sample["split"] != event["split"] or sample["speaker_id"] != event["speaker_id"]
                or sample["feature_file"] != event["feature_file"]
                or event["feature_bundle_id"] != meta["feature_bundle_id"]):
            raise ValueError("invalid assessment split or event identity; test data are not allowed")
        if not event["speaker_id"] or owners.setdefault(event["speaker_id"], event["split"]) != event["split"]:
            raise ValueError("speaker crosses train/validation splits")
        grouped[event["sample_id"]].append(event)
    annotations = parse_annotations(blobs["review_queue.csv"], meta["feature_bundle_id"],
                                    {row["segment_id"]: row for row in events}, samples)
    for event in events:
        label = event_label(event)
        annotation = annotations.get(event["segment_id"])
        if annotation and annotation["reviewed"]:
            if (label != annotation["assessment_label"]
                    or event.get("annotator_id") != annotation["annotator_id"]
                    or event.get("review_source_sha256") != digest(blobs["review_queue.csv"])):
                raise ValueError("linked human label disagrees with reviewed CSV")
        elif label is not None:
            # Incremental linking preserves earlier completed labels when a later
            # CSV omits them or contains an unfinished edit. Require that lineage.
            source_hash = event.get("review_source_sha256", "")
            if (len(source_hash) != 64 or any(c not in "0123456789abcdef" for c in source_hash)
                    or source_hash == digest(blobs["review_queue.csv"])):
                raise ValueError("reviewed event lacks earlier annotation provenance")
    if set(grouped) != set(samples):
        raise ValueError("utterances and events differ")
    splits = {split: {"x": [], "y": [], "events": []} for split in ("train", "validation")}
    reviewed_counts, feature_hashes = Counter(), {}
    input_dim = 4 * meta["feature_dim"] + len(SCALAR_NAMES) + len(MASKS) + 2 * len(phones) + 4
    for sample in utterances:
        rows = sorted(grouped[sample["id"]], key=lambda row: row["event_index"])
        if [row["event_index"] for row in rows] != list(range(sample["events"])):
            raise ValueError("event indices are incomplete or duplicated")
        raw = local_file(directory, sample["feature_file"]).read_bytes()
        feature_hashes[sample["id"]] = digest(raw)
        with np.load(io.BytesIO(raw), allow_pickle=False) as archive:
            arrays = {key: archive[key] for key in archive.files}
        required = {*POOLS, *MASKS, "scalars", "target_ids", "predicted_ids", "operation_ids",
                    "assessment_targets", "assessment_reviewed_mask", "assessment_label_mask",
                    "assessment_loss_mask", "assessment_validation_mask"}
        if not required <= arrays.keys():
            raise ValueError(f"missing assessment arrays: {sorted(required - arrays.keys())}")
        if any(value.ndim < 1 or len(value) != len(rows) or value.dtype.kind == "O"
               or value.dtype.kind == "f" and not np.isfinite(value).all() for value in arrays.values()):
            raise ValueError("invalid feature array length, dtype or finite values")
        labels = [event_label(row) for row in rows]
        targets = np.array([LABEL_IDS.get(label, -100) for label in labels], np.int64)
        binary = targets >= 0
        expected_masks = {"assessment_reviewed_mask": [label is not None for label in labels],
                          "assessment_label_mask": binary,
                          "assessment_loss_mask": binary & (sample["split"] == "train"),
                          "assessment_validation_mask": binary & (sample["split"] == "validation")}
        if arrays["assessment_targets"].dtype != np.int64 or not np.array_equal(arrays["assessment_targets"], targets):
            raise ValueError("assessment targets disagree with reviewed human labels")
        for name, expected in expected_masks.items():
            if arrays[name].dtype != np.bool_ or not np.array_equal(arrays[name], expected):
                raise ValueError(f"invalid human-review/split mask: {name}")
        for index, row in enumerate(rows):
            for key in ("assessment_loss_mask", "assessment_validation_mask"):
                if type(row.get(key)) is not bool or row[key] != bool(expected_masks[key][index]):
                    raise ValueError("event training/validation mask disagrees with human label")
            if arrays["operation_ids"][index] != OPERATION_IDS[row["operation"]]:
                raise ValueError("candidate operation metadata disagree")
            for field, name in (("target_phone", "target_ids"), ("predicted_phone", "predicted_ids")):
                token = arrays[name][index]
                if (None if token == -1 else phones[token] if 0 < token < len(phones) else "INVALID") != row[field]:
                    raise ValueError("phoneme metadata disagree with feature IDs")
            reviewed_counts[f"{sample['split']}/{labels[index] or 'unreviewed'}"] += 1
        matrix = feature_matrix(arrays, meta)
        split = splits[sample["split"]]
        split["x"].append(matrix[binary])
        split["y"].append(targets[binary])
        split["events"].extend(row for row, use in zip(rows, binary) if use)
    for split in splits.values():
        split["x"] = np.concatenate(split["x"]) if split["x"] else np.empty((0, input_dim), np.float32)
        split["y"] = np.concatenate(split["y"]) if split["y"] else np.empty(0, np.int64)
    counts = {name: {label: int(np.sum(split["y"] == code)) for label, code in LABEL_IDS.items()}
              for name, split in splits.items()}
    blockers = [f"missing_reviewed_{split}_{label}" for split, values in counts.items()
                for label, count in values.items() if not count]
    report = {"assessment_training_ready": not blockers, "training_blockers": blockers,
              "binary_class_counts": counts, "reviewed_counts": dict(reviewed_counts),
              "counts": {name: len(split["y"]) for name, split in splits.items()},
              "speakers": {name: len({row["speaker_id"] for row in split["events"]}) for name, split in splits.items()},
              "total_events": len(events), "input_dim": input_dim, "feature_bundle_id": meta["feature_bundle_id"],
              "label_bundle_id": meta["label_bundle_id"], "feature_files_sha256": feature_hashes,
              "input_files_sha256": {name: digest(data) for name, data in blobs.items()},
              "pilot_only": True, "ctc_frozen": True, "probabilities_calibrated": False}
    report["input_content_id"] = object_digest({"files": report["input_files_sha256"],
                                                "features": feature_hashes})
    return splits, meta, report


class AssessmentClassifier(nn.Module):
    """Linear baseline or small MLP, including fitted train-only normalization."""
    def __init__(self, input_dim, hidden_dim=0):
        super().__init__()
        if type(input_dim) is not int or input_dim < 1 or type(hidden_dim) is not int or hidden_dim < 0:
            raise ValueError("input dimension must be positive and hidden dimension nonnegative")
        self.register_buffer("input_mean", torch.zeros(input_dim))
        self.register_buffer("input_scale", torch.ones(input_dim))
        self.classifier = (nn.Sequential(nn.Linear(input_dim, hidden_dim), nn.ReLU(), nn.Linear(hidden_dim, 2))
                           if hidden_dim else nn.Linear(input_dim, 2))

    @torch.no_grad()
    def fit_normalization(self, train_inputs):
        if (train_inputs.ndim != 2 or train_inputs.shape[1] != len(self.input_mean)
                or len(train_inputs) < 1 or not torch.isfinite(train_inputs).all()):
            raise ValueError("normalization requires finite labeled training inputs")
        values = train_inputs.to(dtype=torch.float64)
        self.input_mean.copy_(values.mean(dim=0))
        scale = values.std(dim=0, unbiased=False)
        self.input_scale.copy_(torch.where(scale < 1e-6, torch.ones_like(scale), scale))

    def forward(self, inputs):
        normalized = ((inputs - self.input_mean) / self.input_scale).clamp(-10, 10)
        return self.classifier(normalized)


def classification_metrics(targets, practice_probability, threshold=0.5):
    targets, probability = np.asarray(targets), np.asarray(practice_probability)
    if (targets.ndim != 1 or probability.shape != targets.shape or not len(targets)
            or targets.dtype.kind not in "iu" or not np.isin(targets, [0, 1]).all()
            or not np.isfinite(probability).all() or not 0 < threshold < 1
            or np.any((probability < 0) | (probability > 1))):
        raise ValueError("binary metrics require finite predictions and human binary targets")
    predicted = (probability >= threshold).astype(np.int64)
    confusion = np.bincount(2 * targets + predicted, minlength=4).reshape(2, 2)
    tn, fp, fn, tp = (int(value) for value in confusion.ravel())
    divide = lambda a, b: a / b if b else 0.0
    result = {"count": len(targets), "accuracy": float(np.mean(targets == predicted)),
            "balanced_accuracy": (divide(tp, tp + fn) + divide(tn, tn + fp)) / 2,
            "macro_f1": (divide(2 * tp, 2 * tp + fp + fn) + divide(2 * tn, 2 * tn + fp + fn)) / 2,
            "practice_precision": divide(tp, tp + fp), "practice_recall": divide(tp, tp + fn),
            "false_alarm_rate": divide(fp, fp + tn), "brier_score": float(np.mean((probability - targets) ** 2)),
            "true_accept": tn, "false_practice": fp, "missed_practice": fn, "true_practice": tp,
            "acceptable_support": tn + fp, "practice_support": tp + fn}
    if not tp + fn:
        result["practice_recall"] = None
    if not tn + fp:
        result["false_alarm_rate"] = None
    if not tp + fn or not tn + fp:
        result["balanced_accuracy"] = result["macro_f1"] = None
    return result


def group_metrics(events, targets, probabilities, field, threshold=0.5):
    targets, probabilities = np.asarray(targets), np.asarray(probabilities)
    if len(events) != len(targets) or len(targets) != len(probabilities):
        raise ValueError("event and prediction lengths differ")
    groups = defaultdict(list)
    for index, event in enumerate(events):
        groups[event[field] or "<none>"].append(index)
    result = []
    for name, indices in sorted(groups.items()):
        measured = classification_metrics(targets[indices], probabilities[indices], threshold)
        result.append({field: name, **measured})
    return result


def load_classifier(path, device="cpu", expected_schema=None):
    """Reload only the assessment model, with its fitted normalization and schema."""
    checkpoint = torch.load(path, map_location="cpu", weights_only=True)
    if checkpoint.get("format") != MODEL_FORMAT:
        raise ValueError("not an assessment classifier checkpoint")
    config = checkpoint["config"]
    if expected_schema is not None and config["input_schema"] != expected_schema:
        raise ValueError("assessment input schema differs from checkpoint")
    model = AssessmentClassifier(config["input_dim"], config["hidden_dim"])
    model.load_state_dict(checkpoint["state_dict"], strict=True)
    if (any(not torch.isfinite(value).all() for value in model.state_dict().values())
            or not (model.input_scale > 0).all()):
        raise ValueError("checkpoint contains invalid parameters or normalization")
    return model.to(device).eval(), checkpoint
