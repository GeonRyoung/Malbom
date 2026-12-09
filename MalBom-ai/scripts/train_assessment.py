"""Train only a pronunciation classifier on frozen, human-reviewed segment features."""

import argparse
import json
import math
import signal
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import torch
from torch.nn import functional as F
from torch.utils.data import DataLoader, TensorDataset

from scripts.assessment_model import (
    MODEL_FORMAT, AssessmentClassifier, classification_metrics, digest, group_metrics,
    input_schema, load_bundle,
)
from scripts.assessment_tracking import AssessmentTracker
from scripts.verify_upstream import ROOT


class LabelsNotReady(ValueError):
    def __init__(self, report):
        self.report = report
        super().__init__("assessment labels not ready: " + ", ".join(report["training_blockers"]))


def write_json(path, value):
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
                         encoding="utf-8")
    temporary.replace(path)


def brief(report):
    return {key: value for key, value in report.items()
            if key not in {"feature_files_sha256", "input_files_sha256"}}


@torch.inference_mode()
def evaluate(model, split, device, batch_size, threshold):
    model.eval()
    probabilities, loss_sum = [], 0.0
    for start in range(0, len(split["y"]), batch_size):
        x = torch.from_numpy(split["x"][start:start + batch_size]).to(device)
        y = torch.from_numpy(split["y"][start:start + batch_size]).to(device)
        logits = model(x)
        loss = F.cross_entropy(logits, y, reduction="sum")
        if not torch.isfinite(loss):
            raise RuntimeError("non-finite assessment evaluation loss")
        loss_sum += loss.item()
        probabilities.extend(logits.softmax(-1)[:, 1].cpu().tolist())
    probabilities = np.asarray(probabilities)
    metrics = classification_metrics(split["y"], probabilities, threshold)
    metrics["loss"] = loss_sum / len(split["y"])
    analysis = {
        "confusion_labels": ["acceptable", "needs_practice"],
        "confusion_axes": "rows=actual, columns=predicted",
        "confusion_matrix": [[metrics["true_accept"], metrics["false_practice"]],
                             [metrics["missed_practice"], metrics["true_practice"]]],
        **{name: group_metrics(split["events"], split["y"], probabilities, field, threshold)
           for name, field in (("target_phones", "target_phone"), ("predicted_phones", "predicted_phone"),
                               ("operations", "operation"), ("speakers", "speaker_id"))},
    }
    return metrics, analysis, probabilities


def save_checkpoint(path, model, optimizer, config, epoch, step, validation):
    temporary = path.with_suffix(".tmp")
    # torch.load(..., weights_only=True) can read this without custom Python objects.
    torch.save({"format": MODEL_FORMAT, "config": config, "epoch": epoch, "optimizer_step": step,
                "validation": validation,
                "state_dict": {key: value.detach().cpu() for key, value in model.state_dict().items()},
                "optimizer_state_dict": optimizer.state_dict()}, temporary)
    temporary.replace(path)


def train(args, *, tracker_factory=AssessmentTracker):
    if min(args.epochs, args.batch_size, args.threads) < 1 or args.hidden_dim < 0:
        raise ValueError("epochs, batch size and threads must be positive; hidden dimension nonnegative")
    if (not math.isfinite(args.lr) or args.lr <= 0 or not math.isfinite(args.weight_decay)
            or args.weight_decay < 0 or not 0 < args.threshold < 1):
        raise ValueError("invalid learning rate, weight decay or probability threshold")
    # No CUDA context, optimizer, output directory or remote run before this gate.
    splits, meta, audit = load_bundle(args.bundle)
    if args.check_only:
        return brief(audit)
    if not audit["assessment_training_ready"]:
        raise LabelsNotReady(audit)
    output = args.output.resolve()
    protected_roots = [args.bundle.resolve()] + [Path(meta[key]).resolve() for key in
                       ("source_run", "source_bundle", "source_features") if meta.get(key)]
    if any(output == path or output.is_relative_to(path) for path in protected_roots):
        raise ValueError("assessment output must be outside source data and CTC directories")
    if output.exists():
        raise FileExistsError("assessment output exists; select a new directory")
    torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    device = torch.device(args.device)
    if device.type == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("CUDA unavailable; select --device cpu explicitly for CPU training")
    model = AssessmentClassifier(audit["input_dim"], args.hidden_dim)
    model.fit_normalization(torch.from_numpy(splits["train"]["x"]))
    model.to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=args.weight_decay)
    generator = torch.Generator().manual_seed(args.seed)
    loader = DataLoader(TensorDataset(torch.from_numpy(splits["train"]["x"]),
                                     torch.from_numpy(splits["train"]["y"])),
                        batch_size=args.batch_size, shuffle=True, generator=generator, num_workers=0)
    config = {
        "format": MODEL_FORMAT, "run_kind": "pronunciation-assessment", "bundle": str(args.bundle.resolve()),
        "input_dim": audit["input_dim"], "input_schema": input_schema(meta), "hidden_dim": args.hidden_dim,
        "architecture": "mlp" if args.hidden_dim else "linear", "normalization": "labeled_train_only",
        "normalization_clip": 10.0, "threshold": args.threshold, "threshold_calibrated": False,
        "label_ids": {"acceptable": 0, "needs_practice": 1}, "ctc_frozen": True, "av_encoder_frozen": True,
        "upstream_optimizer_updates": 0, "feature_bundle_id": meta["feature_bundle_id"],
        "label_bundle_id": meta["label_bundle_id"], "input_content_id": audit["input_content_id"],
        "feature_identity": meta["identity"], "counts": audit["counts"],
        "binary_class_counts": audit["binary_class_counts"], "seed": args.seed,
        "epochs": args.epochs, "batch_size": args.batch_size, "lr": args.lr,
        "weight_decay": args.weight_decay, "loss": "unweighted_cross_entropy",
        "selection": "max validation macro_f1; tie: min validation loss", "device": str(device),
        "trainable_parameters": sum(parameter.numel() for parameter in model.parameters()),
        "torch_version": str(torch.__version__), "numpy_version": str(np.__version__),
        "synthetic_data": bool(meta.get("synthetic_data", False)),
        "source_code_sha256": {name: digest((ROOT / "scripts" / name).read_bytes())
                               for name in ("assessment_model.py", "assessment_tracking.py", "train_assessment.py")},
    }
    if device.type == "cuda":
        config["gpu_name"] = torch.cuda.get_device_name(device)
    output.mkdir(parents=True, exist_ok=False)
    write_json(output / "config.json", config)
    write_json(output / "data_audit.json", audit)
    write_json(output / "bundle_meta.json", meta)
    # Snapshot exactly the label/feature inputs used; the source bundle is read-only.
    with (output / "selected_events.jsonl").open("x", encoding="utf-8") as stream:
        for split in splits.values():
            for row in split["events"]:
                selected = {key: row[key] for key in ("segment_id", "sample_id", "split", "speaker_id",
                            "target_phone", "predicted_phone", "operation", "assessment_label", "annotator_id")}
                stream.write(json.dumps(selected, ensure_ascii=False) + "\n")
    tracker, completed_epoch, step, best_epoch = None, 0, 0, 0
    best_score = (-float("inf"), -float("inf"))
    status = {"state": "running", "output": str(output), "completed_epochs": 0, "optimizer_steps": 0,
              "started_at": datetime.now(timezone.utc).isoformat(), "wandb": None}
    write_json(output / "status.json", status)
    try:
        if args.wandb:
            # Full hashes stay in local provenance. The remote config avoids a huge
            # per-utterance hash map and contains no raw media or reviewer notes.
            remote_config = {key: value for key, value in config.items() if key != "feature_identity"}
            tracker = tracker_factory(config=remote_config, output=output, mode=args.wandb_mode)
            status["wandb"] = tracker.metadata
            write_json(output / "status.json", status)
        with (output / "metrics.jsonl").open("x", encoding="utf-8") as history:
            for epoch in range(1, args.epochs + 1):
                started = time.perf_counter()
                model.train()
                optimization_loss = 0.0
                for inputs, targets in loader:
                    optimizer.zero_grad(set_to_none=True)
                    loss = F.cross_entropy(model(inputs.to(device)), targets.to(device))
                    if not torch.isfinite(loss):
                        raise RuntimeError("non-finite assessment training loss")
                    loss.backward()
                    torch.nn.utils.clip_grad_norm_(model.parameters(), 5.0, error_if_nonfinite=True)
                    optimizer.step()
                    step += 1
                    optimization_loss += loss.item() * len(targets)
                measured, analyses, predictions = {}, {}, {}
                for name, split in splits.items():
                    measured[name], analyses[name], predictions[name] = evaluate(
                        model, split, device, args.batch_size, args.threshold)
                scalars = {"assessment/epoch": epoch, "assessment/optimizer_step": step,
                           "train/optimization_loss": optimization_loss / len(splits["train"]["y"]),
                           "train/learning_rate": args.lr, "train/epoch_seconds": time.perf_counter() - started,
                           **{f"{name}/{key}": value for name, metrics in measured.items()
                              for key, value in metrics.items()}}
                validation = measured["validation"]
                score = (validation["macro_f1"], -validation["loss"])
                save_checkpoint(output / "last.pt", model, optimizer, config, epoch, step, validation)
                if score > best_score:
                    best_score, best_epoch = score, epoch
                    save_checkpoint(output / "best.pt", model, optimizer, config, epoch, step, validation)
                    write_json(output / "best_validation.json", {"epoch": epoch, "threshold": args.threshold,
                               **validation, **analyses["validation"]})
                    with (output / "best_validation_predictions.jsonl").open("w", encoding="utf-8") as stream:
                        for event, target, probability in zip(splits["validation"]["events"],
                                splits["validation"]["y"], predictions["validation"]):
                            stream.write(json.dumps({"segment_id": event["segment_id"], "target": int(target),
                                "practice_probability": float(probability),
                                "predicted": int(probability >= args.threshold)}) + "\n")
                write_json(output / f"analysis_epoch_{epoch:04d}.json", analyses)
                history.write(json.dumps(scalars, allow_nan=False) + "\n")
                history.flush()
                completed_epoch = epoch
                status.update(completed_epochs=epoch, optimizer_steps=step, best_epoch=best_epoch)
                write_json(output / "status.json", status)
                print(f"Epoch {epoch}/{args.epochs} | train loss {measured['train']['loss']:.4f} | "
                      f"validation loss {validation['loss']:.4f} | accuracy {validation['accuracy']:.2%} | "
                      f"macro F1 {validation['macro_f1']:.4f} | recall {validation['practice_recall']:.2%} | "
                      f"false alarm {validation['false_alarm_rate']:.2%}", flush=True)
                if tracker:
                    tracker.log_epoch(scalars, analyses)
        if tracker:
            tracker.finish()
        summary = {**status, "state": "completed", "best_epoch": best_epoch,
                   "best_validation_macro_f1": best_score[0], "best_validation_loss": -best_score[1],
                   "counts": audit["counts"], "device": str(device), "upstream_optimizer_updates": 0,
                   "synthetic_data": config["synthetic_data"],
                   "checkpoints_sha256": {name: digest((output / name).read_bytes()) for name in ("best.pt", "last.pt")}}
        write_json(output / "summary.json", summary)
        write_json(output / "status.json", summary)
        return summary
    except BaseException as error:
        status.update(state="interrupted" if isinstance(error, KeyboardInterrupt) else "failed",
                      completed_epochs=completed_epoch, optimizer_steps=step, error=f"{type(error).__name__}: {error}")
        write_json(output / "status.json", status)
        if tracker:
            try:
                tracker.finish(exit_code=1)
            except Exception:
                pass  # Preserve the original training/upload error.
        raise


def make_parser():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, default=ROOT / "data/assessment_features_labeled_pilot")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    parser.add_argument("--output", type=Path, default=ROOT / "reports/local" / f"assessment_{stamp}")
    parser.add_argument("--check-only", action="store_true", help="readiness check; no training, output directory or W&B run")
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cuda")
    parser.add_argument("--epochs", type=int, default=30)
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--seed", type=int, default=2207)
    parser.add_argument("--lr", type=float, default=0.001)
    parser.add_argument("--weight-decay", type=float, default=0.01)
    parser.add_argument("--hidden-dim", type=int, default=0, help="0: linear baseline; positive: one-hidden-layer MLP")
    parser.add_argument("--threshold", type=float, default=0.5, help="fixed practice threshold; not calibrated by this command")
    parser.add_argument("--wandb", action="store_true")
    parser.add_argument("--wandb-mode", choices=("online", "offline"), default="online")
    return parser


def main():
    args = make_parser().parse_args()
    def interrupted(_signum, _frame):
        raise KeyboardInterrupt("termination requested")
    signal.signal(signal.SIGTERM, interrupted)
    try:
        report = train(args)
        print(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False))
        return 2 if args.check_only and not report["assessment_training_ready"] else 0
    except LabelsNotReady as error:
        print(json.dumps(brief(error.report), ensure_ascii=False, indent=2))
        return 2
    except KeyboardInterrupt:
        return 130
    except (ValueError, OSError, RuntimeError) as error:
        print(json.dumps({"state": "failed", "error": f"{type(error).__name__}: {error}"}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
