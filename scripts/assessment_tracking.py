"""W&B logging for a new pronunciation-assessment run; never resumes CTC."""

import os
import uuid

from scripts.experiment_tracking import load_environment, load_wandb_backend
from scripts.link_assessment_labels import LABEL_IDS


class AssessmentTracker:
    def __init__(self, *, config, output, mode="online", backend=None):
        load_environment()
        if mode not in {"online", "offline"}:
            raise ValueError("assessment W&B mode must be explicitly online or offline")
        inherited = [key for key in ("WANDB_RUN_ID", "WANDB_RESUME", "WANDB_RESUME_FROM", "WANDB_FORK_FROM")
                     if os.getenv(key)]
        if inherited:
            raise ValueError(f"unset inherited W&B run/resume settings before assessment: {inherited}")
        self.backend = backend if backend is not None else load_wandb_backend()
        if getattr(self.backend, "run", None) is not None:
            raise ValueError("an existing W&B run is active; assessment needs a separate process/run")
        self.mode = mode
        self.run = self.backend.init(
            project=os.getenv("WANDB_ASSESSMENT_PROJECT") or "malbom-assessment",
            entity=os.getenv("WANDB_ENTITY") or None,
            id=uuid.uuid4().hex, resume="never", reinit="create_new",
            job_type="pronunciation-assessment", name=output.name,
            config=config, mode=mode, dir=str(output), save_code=False,
        )
        self.last_epoch = 0
        try:
            self.run.define_metric("assessment/epoch")
            for prefix in ("train/*", "validation/*", "analysis/*"):
                self.run.define_metric(prefix, step_metric="assessment/epoch")
            self.run.define_metric("validation/macro_f1", summary="max")
        except BaseException:
            self.run.finish(exit_code=1)
            raise

    @property
    def metadata(self):
        return {"mode": self.mode, "run_id": self.run.id,
                "url": self.run.url if self.mode == "online" else None,
                "job_type": "pronunciation-assessment"}

    def table(self, rows):
        columns = list(rows[0])
        return self.backend.Table(columns=columns, data=[[row[key] for key in columns] for row in rows])

    def log_epoch(self, scalars, analyses):
        epoch = scalars["assessment/epoch"]
        if epoch <= self.last_epoch:
            raise ValueError("assessment epochs must increase")
        payload = {key: value for key, value in scalars.items() if value is not None}
        for split, analysis in analyses.items():
            labels = list(LABEL_IDS)
            confusion_rows = [
                {"actual": actual, "predicted": predicted, "count": analysis["confusion_matrix"][i][j]}
                for i, actual in enumerate(labels) for j, predicted in enumerate(labels)]
            payload[f"analysis/{split}_confusion_matrix"] = self.table(confusion_rows)
            for group in ("target_phones", "predicted_phones", "operations"):
                payload[f"analysis/{split}_{group}"] = self.table(analysis[group])
        # One log call per epoch keeps scalar and table histories on the same step.
        self.run.log(payload, step=epoch)
        self.last_epoch = epoch

    def finish(self, exit_code=0):
        self.run.finish(exit_code=exit_code)
