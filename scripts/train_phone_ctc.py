"""Train a phoneme CTC head on cached OLKAVS encoder features."""

import argparse
import json
import math
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from torch.nn.utils.rnn import pad_sequence
from torch.utils.data import DataLoader, Dataset

from scripts.check_checkpoint import sha256
from scripts.experiment_tracking import ExperimentTracker
from scripts.phone_metrics import PhoneMetrics
from scripts.verify_upstream import ROOT


class Utterances(Dataset):
    def __init__(self, rows, directory, feature_dim):
        self.rows = rows
        self.directory = directory
        self.feature_dim = feature_dim

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, index):
        row = self.rows[index]
        sample_id = row["id"]
        matrix = np.load(self.directory / f"{sample_id}.npy", allow_pickle=False)
        targets = row["phone_ids"]
        min_frames = len(targets) + sum(a == b for a, b in zip(targets, targets[1:]))
        if (matrix.ndim != 2 or matrix.shape[1] != self.feature_dim
                or matrix.shape[0] < min_frames or matrix.dtype != np.float32
                or not np.isfinite(matrix).all()):
            raise ValueError(f"invalid features or insufficient CTC frames: {sample_id}")
        return torch.from_numpy(matrix), torch.tensor(targets, dtype=torch.long), row["speaker_id"]


def collate(batch):
    matrices, targets, speakers = zip(*batch)
    return (pad_sequence(matrices, batch_first=True), targets, speakers,
            torch.tensor([len(matrix) for matrix in matrices]),
            torch.tensor([len(target) for target in targets]))


def read_dataset(bundle, feature_directory):
    manifest = bundle / "manifest.jsonl"
    labels = json.loads((bundle / "meta.json").read_text(encoding="utf-8"))
    features = json.loads((feature_directory / "meta.json").read_text(encoding="utf-8"))
    if features["manifest_sha256"] != sha256(manifest):
        raise ValueError("feature cache was generated for a different utterance manifest")
    phones = labels["phones"]
    if labels["blank_id"] != 0 or phones[0] != "<blank>" or len(set(phones)) != len(phones):
        raise ValueError("expected unique phone tokens and CTC blank at index zero")
    rows = [json.loads(line) for line in manifest.read_text(encoding="utf-8").splitlines()]
    splits = {"train": [], "validation": []}
    owners, seen = {}, set()
    for row in rows:
        sample_id, split = row["id"], row["split"]
        if (sample_id in seen or not sample_id or Path(sample_id).name != sample_id
                or sample_id in {".", ".."} or split not in splits):
            raise ValueError(f"invalid utterance or split: {sample_id}")
        seen.add(sample_id)
        speaker = row["speaker_id"]
        if not speaker or owners.setdefault(speaker, split) != split:
            raise ValueError(f"speaker crosses train/validation splits: {speaker}")
        ids = row["phone_ids"]
        if not ids or any(type(token) is not int or not 0 < token < len(phones) for token in ids):
            raise ValueError(f"invalid phone target: {sample_id}")
        if [phones[token] for token in ids] != row["phones"]:
            raise ValueError(f"phone symbols and IDs disagree: {sample_id}")
        if row["phone_label_source"] != labels["label_source"]:
            raise ValueError(f"inconsistent label source: {sample_id}")
        splits[split].append(row)
    if not all(splits.values()) or features["counts"] != dict(Counter(row["split"] for row in rows)):
        raise ValueError("feature counts do not match the train/validation manifest")
    return splits, labels, features


def batch_loss(head, criterion, batch, device):
    matrix, targets, _, input_lengths, target_lengths = batch
    logits = head(matrix.to(device))
    target = torch.cat(targets).to(device)
    loss = criterion(F.log_softmax(logits, dim=-1).transpose(0, 1).contiguous(),
                     target, input_lengths, target_lengths)
    if not torch.isfinite(loss):
        raise RuntimeError("non-finite CTC loss")
    return loss, logits


@torch.inference_mode()
def validate(head, criterion, loader, device, phones):
    head.eval()
    metrics = PhoneMetrics(blank_id="<blank>")
    loss_total = 0.0
    for batch in loader:
        loss, logits = batch_loss(head, criterion, batch, device)
        loss_total += loss.item()
        predictions = logits.argmax(dim=-1).cpu().tolist()
        _, targets, speakers, lengths, _ = batch
        for reference, prediction, speaker, length in zip(targets, predictions, speakers, lengths):
            metrics.update([phones[token] for token in reference.tolist()],
                           [phones[token] for token in prediction[:length.item()]],
                           speaker_id=speaker)
    return metrics, loss_total / metrics.counts["reference_phones"]


def write_json(path, payload):
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    temp.replace(path)


def save_checkpoint(path, head, config, epoch, step, per):
    temp = path.with_suffix(".tmp")
    torch.save({"state_dict": {name: value.detach().cpu() for name, value in head.state_dict().items()},
                "config": config, "epoch": epoch, "optimizer_step": step,
                "validation_per": per}, temp)
    temp.replace(path)


def train(args):
    if min(args.epochs, args.batch_size, args.threads, args.log_every) < 1:
        raise ValueError("epochs, batch size, threads and log interval must be positive")
    if not math.isfinite(args.lr) or args.lr <= 0:
        raise ValueError("learning rate must be finite and positive")
    torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    device = torch.device(args.device)
    if device.type == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("CUDA is unavailable in this process")
    splits, labels, features = read_dataset(args.bundle, args.features)
    loaders = {split: DataLoader(Utterances(rows, args.features, features["feature_dim"]),
                                 batch_size=args.batch_size, shuffle=split == "train",
                                 collate_fn=collate, num_workers=0)
               for split, rows in splits.items()}
    config = {"features": features, "label_source": labels["label_source"], "phones": labels["phones"],
              "device": str(device), "batch_size": args.batch_size, "epochs": args.epochs,
              "batches_per_epoch": len(loaders["train"]), "seed": args.seed, "lr": args.lr,
              "head": "layer_norm_linear", "ctc_loss_normalization": "reference_phone_count"}
    args.output.mkdir(parents=True, exist_ok=False)
    write_json(args.output / "config.json", config)
    head = nn.Sequential(nn.LayerNorm(features["feature_dim"]),
                         nn.Linear(features["feature_dim"], len(labels["phones"]))).to(device)
    criterion = nn.CTCLoss(blank=0, reduction="sum")
    optimizer = torch.optim.AdamW(head.parameters(), lr=args.lr)
    tracker = None
    if args.wandb:
        tracker = ExperimentTracker(stage="phone-ctc", config=config, name=args.output.name,
                                    output_dir=args.output)
    best_per, best_epoch, step = float("inf"), 0, 0
    completed = False
    try:
        with (args.output / "metrics.jsonl").open("x", encoding="utf-8") as history:
            for epoch in range(1, args.epochs + 1):
                head.train()
                train_loss_sum, train_phones = 0.0, 0
                started = time.perf_counter()
                for batch_index, batch in enumerate(loaders["train"], start=1):
                    optimizer.zero_grad(set_to_none=True)
                    loss_sum, _ = batch_loss(head, criterion, batch, device)
                    reference_count = int(batch[4].sum().item())
                    loss = loss_sum / reference_count
                    loss.backward()
                    grad_norm = nn.utils.clip_grad_norm_(head.parameters(), 5.0, error_if_nonfinite=True)
                    optimizer.step()
                    step += 1
                    train_loss_sum += loss_sum.item()
                    train_phones += reference_count
                    if step % args.log_every == 0 or batch_index == len(loaders["train"]):
                        examples = min(batch_index * args.batch_size, len(splits["train"]))
                        diagnostics = {"gradient_norm": grad_norm.item(),
                                       "examples_per_sec": examples / (time.perf_counter() - started)}
                        if device.type == "cuda":
                            diagnostics["gpu_peak_allocated_mib"] = (
                                torch.cuda.max_memory_allocated(device) / 1024**2
                            )
                        training = {"trainer/optimizer_step": step, "train/ctc_loss": loss.item(),
                                    "train/learning_rate": args.lr,
                                    **{f"train/{key}": value for key, value in diagnostics.items()}}
                        history.write(json.dumps(training) + "\n")
                        history.flush()
                        if tracker:
                            tracker.train_step(optimizer_step=step, ctc_loss=loss.item(),
                                               learning_rate=args.lr, **diagnostics)
                train_seconds = time.perf_counter() - started
                metrics, validation_loss = validate(head, criterion, loaders["validation"],
                                                    device, labels["phones"])
                validation = metrics.summary()
                epoch_metrics = {"trainer/epoch": epoch, "trainer/optimizer_step": step,
                                 "train/epoch_ctc_loss": train_loss_sum / train_phones,
                                 "train/epoch_seconds": train_seconds,
                                 "validation/ctc_loss": validation_loss,
                                 **{f"validation/{key}": value for key, value in validation.items()}}
                history.write(json.dumps(epoch_metrics) + "\n")
                history.flush()
                print(f"Epoch {epoch}/{args.epochs} | steps {step} | "
                      f"train CTC {train_loss_sum / train_phones:.4f} | "
                      f"validation CTC {validation_loss:.4f} | PER {validation['per']:.2%}", flush=True)
                save_checkpoint(args.output / "last.pt", head, config, epoch, step, validation["per"])
                if validation["per"] < best_per:
                    best_per, best_epoch = validation["per"], epoch
                    save_checkpoint(args.output / "best.pt", head, config, epoch, step, best_per)
                    write_json(args.output / "best_validation.json", {
                        "epoch": epoch, "ctc_loss": validation_loss, **validation,
                        "speakers": metrics.speaker_rows(), "confusions": metrics.confusion_rows(),
                    })
                if tracker:
                    tracker.validation_epoch(epoch=epoch, metrics=metrics, ctc_loss=validation_loss,
                                             train_ctc_loss=train_loss_sum / train_phones,
                                             train_seconds=train_seconds)
        completed = True
    finally:
        if tracker:
            tracker.finish(exit_code=0 if completed else 1)
    summary = {"completed_epochs": args.epochs, "optimizer_steps": step, "best_epoch": best_epoch,
               "best_validation_per": best_per, "counts": features["counts"],
               "feature_mode": features["mode"], "device": str(device),
               "label_source": labels["label_source"], "output": str(args.output)}
    write_json(args.output / "summary.json", summary)
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, default=ROOT / "data/phone_pilot")
    parser.add_argument("--features", type=Path, default=ROOT / "data/phone_features_pilot")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    parser.add_argument("--output", type=Path, default=ROOT / "reports/local" / f"phone_ctc_{stamp}")
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cuda")
    parser.add_argument("--epochs", type=int, default=8)
    parser.add_argument("--batch-size", type=int, default=4)
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--log-every", type=int, default=10)
    parser.add_argument("--seed", type=int, default=2207)
    parser.add_argument("--lr", type=float, default=0.003)
    parser.add_argument("--wandb", action="store_true")
    print(json.dumps(train(parser.parse_args()), indent=2))


if __name__ == "__main__":
    main()
