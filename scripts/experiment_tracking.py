"""Shared local JSONL and W&B logger for measured experiment metrics."""

import importlib
import json
import math
import os
import re
from pathlib import Path

from scripts.verify_upstream import ROOT


def load_environment():
    try:
        from dotenv import load_dotenv
    except ImportError:
        return
    load_dotenv(ROOT / ".env", override=False)


def load_wandb_backend():
    try:
        return importlib.import_module("wandb")
    except ImportError as error:
        if isinstance(error, ModuleNotFoundError) and error.name == "wandb":
            message = ("W&B is missing; run uv pip install --python .venv-baseline/bin/python "
                       "-r requirements/development.txt")
        else:
            message = f"W&B import failed; check wandb/protobuf compatibility. Original error: {error}"
        raise RuntimeError(message) from error


def define_epoch_training_metrics(run):
    for name in ("train/epoch_ctc_loss", "train/epoch_seconds"):
        run.define_metric(name, step_metric="trainer/epoch")


class ExperimentTracker:
    def __init__(self, *, stage, config, name=None, mode=None, backend=None, output_dir=None):
        load_environment()
        self.mode = mode or os.getenv("WANDB_MODE", "online")
        if self.mode not in {"online", "offline"}:
            raise ValueError("WANDB_MODE must be online or offline")
        self.backend = backend if backend is not None else load_wandb_backend()
        directory = Path(output_dir) if output_dir else ROOT / "reports/local"
        directory.mkdir(parents=True, exist_ok=True)
        # Online failures propagate. Offline operation is always explicit.
        self.run = self.backend.init(
            project=os.getenv("WANDB_PROJECT", "malbom-phoneme"),
            entity=os.getenv("WANDB_ENTITY") or None, job_type=stage, name=name,
            config=config, mode=self.mode, dir=str(directory), save_code=False,
        )
        run_id = re.sub(r"[^A-Za-z0-9_-]", "_", str(self.run.id))
        self.history = directory / "metrics" / f"{run_id}.jsonl"
        self.history.parent.mkdir(parents=True, exist_ok=True)
        self.last_train_step = -1
        self.last_validation_epoch = 0
        self.run.define_metric("trainer/optimizer_step")
        self.run.define_metric("trainer/epoch")
        self.run.define_metric("train/*", step_metric="trainer/optimizer_step")
        define_epoch_training_metrics(self.run)
        self.run.define_metric("validation/*", step_metric="trainer/epoch")
        self.run.define_metric("validation/per", summary="min")

    def log(self, metrics):
        scalars = {}
        for key, value in metrics.items():
            if hasattr(value, "item"):
                value = value.item()
            if not isinstance(value, (int, float)):
                raise ValueError(f"metric {key} must be a numeric scalar")
            if isinstance(value, float) and not math.isfinite(value):
                raise ValueError("non-finite metrics must be diagnosed before logging")
            scalars[key] = value
        # Keep a local numeric history, independently of cloud dashboard rendering.
        with self.history.open("a", encoding="utf-8") as stream:
            stream.write(json.dumps(scalars, ensure_ascii=False, allow_nan=False) + "\n")
        self.run.log(scalars)

    def train_step(self, *, optimizer_step, ctc_loss, learning_rate, **diagnostics):
        if optimizer_step <= self.last_train_step:
            raise ValueError("optimizer_step must increase between training log calls")
        values = {"trainer/optimizer_step": optimizer_step,
                  "train/ctc_loss": float(ctc_loss), "train/learning_rate": float(learning_rate)}
        values.update({f"train/{key}": value for key, value in diagnostics.items()})
        self.log(values)
        self.last_train_step = optimizer_step

    def validation_epoch(self, *, epoch, metrics, ctc_loss=None,
                         train_ctc_loss=None, train_seconds=None):
        if epoch <= self.last_validation_epoch:
            raise ValueError("validation epoch must increase and start at 1")
        summary = metrics.summary()
        values = {"trainer/epoch": epoch,
                  **{f"validation/{key}": value for key, value in summary.items()}}
        if ctc_loss is not None:
            values["validation/ctc_loss"] = float(ctc_loss)
        if train_ctc_loss is not None:
            values["train/epoch_ctc_loss"] = float(train_ctc_loss)
        if train_seconds is not None:
            values["train/epoch_seconds"] = float(train_seconds)
        self.log(values)
        for name, rows in (("speakers", metrics.speaker_rows()),
                           ("phone_confusions", metrics.confusion_rows())):
            columns = list(rows[0])
            table = self.backend.Table(
                columns=columns, data=[[row[k] for k in columns] for row in rows]
            )
            self.run.log({"trainer/epoch": epoch, f"analysis/{name}": table})
        self.last_validation_epoch = epoch

    def finish(self, exit_code=0):
        self.run.finish(exit_code=exit_code)

    @property
    def url(self):
        return self.run.url if self.mode == "online" else None
