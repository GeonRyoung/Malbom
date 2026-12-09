"""Evaluate the frozen validation-selected AV CTC head on VS2/VS3, without training."""

import argparse
import fcntl
import json
import subprocess
import sys
import time
from collections import Counter
from pathlib import Path

from scripts.check_checkpoint import sha256
from scripts.pipeline_status import read_status, write_status
from scripts.verify_upstream import ROOT


DEFAULT_RUN = ROOT / "reports/local/phone_ctc_20261111T092359542177Z"
STATUS = ROOT / "reports/local/av_evaluation_status.json"
LOG = ROOT / "reports/local/av_evaluation.log"


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def read_rows(path):
    with Path(path).open(encoding="utf-8") as stream:
        return [json.loads(line) for line in stream if line.strip()]


def audit_test_split(test_rows, development_rows):
    if not test_rows or any(row["split"] != "test" for row in test_rows):
        raise ValueError("evaluation requires a nonempty test-only split")
    ids = [row["id"] for row in test_rows]
    if len(set(ids)) != len(ids) or any(not value or Path(value).name != value for value in ids):
        raise ValueError("test IDs must be unique, nonempty file names")
    if any(Path(row["source_tar"]).name not in {"VS2.tar", "VS3.tar"}
           or Path(row["label_tar"]).name not in {"VL2.tar", "VL3.tar"} for row in test_rows):
        raise ValueError("only the held-out VS2/VL2 and VS3/VL3 pairs may be evaluated")
    if any(Path(row["source_tar"]).stem[2:] != Path(row["label_tar"]).stem[2:]
           for row in test_rows):
        raise ValueError("test source and label archive numbers differ")
    speakers = {row["speaker_id"] for row in test_rows}
    if not all(speakers):
        raise ValueError("test speaker IDs are required")
    overlap = {
        "speakers": speakers & {row["speaker_id"] for row in development_rows},
        "utterances": set(ids) & {row["id"] for row in development_rows},
        "recordings": {row["id"].rsplit("_", 1)[0] for row in test_rows}
        & {row["id"].rsplit("_", 1)[0] for row in development_rows},
    }
    if any(overlap.values()):
        raise ValueError("test data overlaps train/validation: " + str(
            {key: sorted(values) for key, values in overlap.items() if values}))
    return {"test_samples": len(test_rows), "test_speakers": len(speakers),
            "source_archives": dict(Counter(Path(row["source_tar"]).name for row in test_rows)),
            "speaker_overlap": [], "utterance_overlap": [], "recording_overlap": []}


def frozen_plan(run_dir, development_bundle):
    config = read_json(run_dir / "config.json")
    summary = read_json(run_dir / "summary.json")
    if summary["feature_mode"] != "av":
        raise ValueError("select the completed AV training run")
    development_hash = sha256(development_bundle / "manifest.jsonl")
    if config["features"]["manifest_sha256"] != development_hash:
        raise ValueError("development manifest differs from this training run")
    policy = read_json(ROOT / "configs/validation_policy.json")
    if set(policy["test_source_archives"]) != {"VS2.tar", "VS3.tar"}:
        raise ValueError("the held-out archive policy changed")
    return {"run_dir": str(run_dir), "selected_epoch": summary["best_epoch"],
            "selection_metric": "validation/per", "selection_value": summary["best_validation_per"],
            "head_sha256": sha256(run_dir / "best.pt"),
            "training_config_sha256": sha256(run_dir / "config.json"),
            "development_manifest_sha256": development_hash,
            "upstream_checkpoint_sha256": config["features"]["checkpoint_sha256"],
            "visual_checkpoint_sha256": config["features"]["visual_features"]["checkpoint_sha256"],
            "test_source_archives": ["VS2.tar", "VS3.tar"],
            "test_used_for_model_selection": False, "optimizer_updates": 0}


def evaluation_plans_match(saved, current):
    # Windows paths mounted in WSL can name the same directory with different
    # capitalization. All model/data hashes must still match exactly.
    if {key: value for key, value in saved.items() if key != "run_dir"} != {
            key: value for key, value in current.items() if key != "run_dir"}:
        return False
    try:
        return Path(saved["run_dir"]).samefile(current["run_dir"])
    except (KeyError, OSError, TypeError):
        return False


def run_module(name, *arguments):
    command = [sys.executable, "-u", "-m", f"scripts.{name}", *map(str, arguments)]
    write_status(STATUS, "running", stage=name)
    print("Running " + " ".join(command), flush=True)
    with LOG.open("a", encoding="utf-8") as log:
        log.write("Running " + " ".join(command) + "\n")
        child = subprocess.Popen(command, cwd=ROOT, stdout=subprocess.PIPE,
                                 stderr=subprocess.STDOUT, text=True, bufsize=1)
        try:
            for line in child.stdout:
                print(line, end="", flush=True)
                log.write(line)
                log.flush()
                write_status(STATUS, "running", stage=name)
            code = child.wait()
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()
            child.stdout.close()
    if code:
        raise subprocess.CalledProcessError(code, command)


def checked_cache(directory, manifest, checkpoint, mode):
    meta = read_json(directory / "meta.json")
    if (meta["manifest_sha256"] != sha256(manifest) or meta["checkpoint_sha256"] != sha256(checkpoint)
            or meta["mode"] != mode):
        raise ValueError(f"evaluation cache inputs changed: {directory}")
    return meta


def check_test_bundle(bundle):
    preparation = read_json(bundle / "preparation.json")
    if (preparation.get("splits") != ["test"] or preparation.get("test_limit") != 0
            or preparation["video_limit"] != -1 or preparation["min_seconds"] != 0
            or preparation["max_seconds"] != 0
            or preparation["index_sha256"] != sha256(ROOT / "manifests/olkavs_utterances.jsonl")):
        raise ValueError("final evaluation requires all eligible held-out utterances without duration limits")
    rows = read_rows(bundle / "manifest.jsonl")
    meta = read_json(bundle / "meta.json")
    if (meta["counts"] != {"test": len(rows)} or meta["mouth_crops"] != len(rows)
            or {Path(row["source_tar"]).name for row in rows} != {"VS2.tar", "VS3.tar"}):
        raise ValueError("final test bundle must contain both held-out archives and all mouth clips")
    return rows


def evaluate(run_dir, bundle, features, development_bundle, output, device, batch_size, wandb=False):
    import torch
    from torch import nn
    from torch.utils.data import DataLoader
    from scripts.train_phone_ctc import Utterances, collate, validate

    plan = frozen_plan(run_dir, development_bundle)
    rows = read_rows(bundle / "manifest.jsonl")
    audit = audit_test_split(rows, read_rows(development_bundle / "manifest.jsonl"))
    labels, meta, config = (read_json(bundle / "meta.json"), read_json(features / "meta.json"),
                            read_json(run_dir / "config.json"))
    for key in ("checkpoint_sha256", "config_sha256", "feature_dim"):
        if meta[key] != config["features"][key]:
            raise ValueError(f"test and training encoder inputs differ: {key}")
    if (meta["mode"] != "av" or meta["counts"] != {"test": len(rows)}
            or meta["manifest_sha256"] != sha256(bundle / "manifest.jsonl")
            or labels["phones"] != config["phones"] or labels["blank_id"] != 0
            or labels["label_source"] != config["label_source"]
            or meta["visual_features"]["checkpoint_sha256"] != plan["visual_checkpoint_sha256"]):
        raise ValueError("test features or labels do not match the frozen model")
    phones = labels["phones"]
    for row in rows:
        ids = row["phone_ids"]
        if (not ids or any(type(token) is not int or not 0 < token < len(phones) for token in ids)
                or [phones[token] for token in ids] != row["phones"]
                or row["phone_label_source"] != labels["label_source"]):
            raise ValueError(f"invalid test phoneme target: {row['id']}")
    payload = torch.load(run_dir / "best.pt", map_location="cpu", weights_only=True)
    if payload["config"] != config or payload["epoch"] != plan["selected_epoch"]:
        raise ValueError("checkpoint and selected training run differ")
    head = nn.Sequential(nn.LayerNorm(meta["feature_dim"]), nn.Linear(meta["feature_dim"], len(phones)))
    head.load_state_dict(payload["state_dict"], strict=True)
    head.to(device).eval().requires_grad_(False)
    loader = DataLoader(Utterances(rows, features, meta["feature_dim"]), batch_size=batch_size,
                        shuffle=False, collate_fn=collate, num_workers=0)
    print(f"Evaluating frozen epoch {plan['selected_epoch']}: {len(rows)} test utterances", flush=True)
    started = time.perf_counter()
    metrics, loss = validate(head, nn.CTCLoss(blank=0, reduction="sum"), loader, torch.device(device), phones)
    if sha256(run_dir / "best.pt") != plan["head_sha256"]:
        raise ValueError("selected weights changed during evaluation")
    report = {"state": "completed", "plan": plan, "split_audit": audit,
              "test_manifest_sha256": meta["manifest_sha256"], "device": device,
              "label_source": labels["label_source"], "test": {"ctc_loss": loss, **metrics.summary()},
              "speakers": metrics.speaker_rows(), "confusions": metrics.confusion_rows(),
              "evaluation_seconds": time.perf_counter() - started,
              "pronunciation_error_detection_validated": False}
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(".tmp")
    temporary.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(output)
    if wandb:
        from scripts.experiment_tracking import ExperimentTracker
        tracker = ExperimentTracker(stage="phone-ctc-test", config=plan,
                                    name=f"test-{run_dir.name}", output_dir=output.parent)
        completed = False
        try:
            tracker.log({f"test/{key}": value for key, value in report["test"].items()})
            for name in ("speakers", "confusions"):
                data = report[name]
                columns = list(data[0])
                tracker.run.log({f"test_analysis/{name}": tracker.backend.Table(
                    columns=columns, data=[[row[key] for key in columns] for row in data])})
            report["wandb_url"] = tracker.url
            completed = True
        finally:
            tracker.finish(exit_code=0 if completed else 1)
        temporary.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        temporary.replace(output)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-dir", type=Path, default=DEFAULT_RUN)
    parser.add_argument("--development-bundle", type=Path, default=ROOT / "data/phone_av_full")
    parser.add_argument("--device", choices=("auto", "cpu", "cuda"), default="auto")
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--prepare-only", action="store_true")
    parser.add_argument("--wandb", action="store_true")
    args = parser.parse_args()
    if min(args.batch_size, args.threads) < 1:
        parser.error("batch size and threads must be positive")
    import torch
    torch.set_num_threads(args.threads)
    device = ("cuda" if torch.cuda.is_available() else "cpu") if args.device == "auto" else args.device
    if device == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("CUDA is unavailable here; run this evaluation task in the regular VS Code WSL terminal")
    bundle, visual, features = (ROOT / f"data/{name}" for name in
                                ("phone_av_test", "visual_features_test", "phone_av_features_test"))
    output = ROOT / "reports/local" / f"test_{args.run_dir.name}.json"
    plan = frozen_plan(args.run_dir, args.development_bundle)
    index = read_rows(ROOT / "manifests/olkavs_utterances.jsonl")
    audit_test_split([row for row in index if row["split"] == "test"],
                     [row for row in index if row["split"] != "test"])
    plan_path = output.with_name(f"{output.stem}.plan.json")
    if plan_path.is_file() and not evaluation_plans_match(read_json(plan_path), plan):
        raise ValueError("the frozen evaluation plan changed; use a different source run")
    plan_path.write_text(json.dumps(plan, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    with (ROOT / "reports/local/.av_evaluation.lock").open("a+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        worker_path = bundle.with_name(f".{bundle.name}.worker.json")
        worker = read_status(worker_path)
        if not bundle.exists() and worker.get("state") == "running":
            print("Waiting for test preparation; see reports/local/prepare_av_test.log", flush=True)
        while not bundle.exists() and worker.get("state") == "running":
            write_status(STATUS, "waiting", stage="prepare_phone_data", bundle=str(bundle))
            time.sleep(2)
            worker = read_status(worker_path)
        if not bundle.exists():
            run_module("preparation_worker", "--output", bundle, "--split", "test", "--test-limit", 0,
                       "--min-seconds", 0, "--max-seconds", 0, "--video-limit", -1, "--resume")
        check_test_bundle(bundle)
        if args.prepare_only:
            write_status(STATUS, "prepared", bundle=str(bundle), plan=str(plan_path))
            print("Test preparation completed. The selected model has not been evaluated yet.", flush=True)
            return
        if not visual.exists():
            run_module("encode_visual_features", "--bundle", bundle, "--output", visual, "--device", device,
                       "--threads", args.threads)
        visual_meta = checked_cache(visual, bundle / "manifest.jsonl",
                                    ROOT / "checkpoints/oxford_visual_frontend.pt", "oxford_visual")
        if not features.exists():
            run_module("encode_phone_features", "--bundle", bundle, "--output", features,
                       "--video-features", visual, "--device", device, "--threads", args.threads)
        feature_meta = checked_cache(features, bundle / "manifest.jsonl",
                                     ROOT / "checkpoints/audio_visual.pt", "av")
        if feature_meta.get("visual_features") != visual_meta:
            raise ValueError("test AV and visual feature caches differ")
        report = evaluate(args.run_dir, bundle, features, args.development_bundle, output, device,
                          args.batch_size, wandb=args.wandb)
        write_status(STATUS, "completed", report=str(output), test_per=report["test"]["per"])
        print(json.dumps({"test_samples": report["test"]["samples"], "test_per": report["test"]["per"],
                          "optimizer_updates": 0, "output": str(output)}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        write_status(STATUS, "stopped")
        raise
    except BlockingIOError:
        raise SystemExit("An evaluation is already running; see reports/local/av_evaluation_status.json")
    except Exception as error:
        write_status(STATUS, "failed", error=str(error))
        raise
