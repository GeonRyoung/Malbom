"""Append missing measured epoch training metrics to the original completed W&B run."""

import argparse
import hashlib
import json
import math
import re
from pathlib import Path

from scripts.experiment_tracking import (
    define_epoch_training_metrics, load_environment, load_wandb_backend,
)


EPOCH_KEYS = ("train/epoch_ctc_loss", "train/epoch_seconds")


def read_rows(path):
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()
            if line.strip()]


def sync_epoch_metrics(run_dir, run_path, *, backend=None, dry_run=False):
    parts = run_path.split("/")
    if len(parts) != 3 or not all(re.fullmatch(r"[A-Za-z0-9_.-]+", p) for p in parts):
        raise ValueError("run path must be entity/project/run_id")
    entity, project, run_id = parts
    run_dir = Path(run_dir)
    summary_path = run_dir / "summary.json"
    if not summary_path.is_file():
        raise ValueError("training must finish successfully before syncing epoch metrics")
    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    epochs = [row for row in read_rows(run_dir / "metrics.jsonl") if "trainer/epoch" in row]
    if [r["trainer/epoch"] for r in epochs] != list(range(1, summary["completed_epochs"] + 1)):
        raise ValueError("local epoch history is incomplete or duplicated")
    # This file binds the requested cloud run ID to this local training result.
    sent = read_rows(run_dir / "metrics" / f"{run_id}.jsonl")
    pending = []
    for row in epochs:
        epoch = row["trainer/epoch"]
        event = {"trainer/epoch": epoch}
        for key in EPOCH_KEYS:
            value = row[key]
            if type(value) not in (int, float) or not math.isfinite(value) or value < 0:
                raise ValueError(f"invalid measured epoch metric: {key}")
            existing = [r[key] for r in sent if r.get("trainer/epoch") == epoch and key in r]
            if any(v != value for v in existing):
                raise ValueError(f"local and tracked epoch metrics disagree: {epoch} {key}")
            if not existing:
                event[key] = value
        if len(event) > 1:
            pending.append(event)
    fingerprint = hashlib.sha256(json.dumps(
        {"run_path": run_path, "events": pending}, sort_keys=True,
    ).encode()).hexdigest()
    receipt_path = run_dir / "epoch_metric_sync.json"
    if receipt_path.is_file():
        receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
        if receipt.get("fingerprint") == fingerprint:
            return {**receipt, "status": "already_synced"}
    result = {"run_path": run_path, "epochs": [r["trainer/epoch"] for r in pending],
              "metric_names": list(EPOCH_KEYS), "fingerprint": fingerprint}
    if dry_run or not pending:
        return {**result, "status": "dry_run" if dry_run else "no_missing_metrics"}
    load_environment()
    backend = backend if backend is not None else load_wandb_backend()
    # Always resume the existing run; a wrong/missing ID must never create a new run.
    run = backend.init(entity=entity, project=project, id=run_id, resume="must",
                       mode="online", dir=str(run_dir), save_code=False)
    completed = False
    try:
        run.define_metric("trainer/epoch")
        define_epoch_training_metrics(run)
        for event in pending:
            # Custom epoch values are appended at new W&B history steps.
            # No training, validation replay, or history-step rewind is involved.
            run.log(event)
        completed = True
    finally:
        run.finish(exit_code=0 if completed else 1)
    result.update(status="synced", url=run.url)
    # Write the receipt only after finish() completes the SDK's upload.
    temporary = receipt_path.with_suffix(".tmp")
    temporary.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(receipt_path)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-dir", type=Path, required=True)
    parser.add_argument("--run-path", required=True, help="entity/project/run_id")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    print(json.dumps(sync_epoch_metrics(args.run_dir, args.run_path, dry_run=args.dry_run),
                     ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
