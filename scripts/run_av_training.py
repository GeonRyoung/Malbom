"""Prepare Oxford/OLKAVS AV features and train a phoneme CTC head with W&B."""

import argparse
import fcntl
import json
import os
import subprocess
import sys
import time
from pathlib import Path

from scripts.check_checkpoint import sha256
from scripts.convert_visual_frontend import SOURCE_URL
from scripts.experiment_tracking import load_environment, load_wandb_backend
from scripts.verify_upstream import ROOT
from scripts.pipeline_status import read_status, write_status

STATUS_PATH = ROOT / "reports/local/av_pipeline_status.json"


def run_module(module, *arguments, python=None):
    if (ROOT / "reports/local/training.pause").exists():
        write_status(STATUS_PATH, "paused")
        raise SystemExit("Training is paused by request. Resume after clearing reports/local/training.pause.")
    command = [str(python or sys.executable), "-u", "-m", f"scripts.{module}", *map(str, arguments)]
    write_status(STATUS_PATH, "running", stage=module)
    print("Running " + " ".join(command), flush=True)
    log_path = ROOT / "reports/local/av_pipeline.log"
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with log_path.open("a", encoding="utf-8") as log:
        log.write("Running " + " ".join(command) + "\n")
        log.flush()
        child = subprocess.Popen(command, cwd=ROOT, stdout=subprocess.PIPE,
                                 stderr=subprocess.STDOUT, text=True, bufsize=1)
        try:
            for line in child.stdout:
                print(line, end="", flush=True)
                log.write(line)
                log.flush()
                write_status(STATUS_PATH, "running", stage=module)
            returncode = child.wait()
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()
            child.stdout.close()
    if returncode:
        raise subprocess.CalledProcessError(returncode, command)


def check_cache(directory, manifest, checkpoint, mode):
    meta = json.loads((directory / "meta.json").read_text(encoding="utf-8"))
    if (meta["manifest_sha256"] != sha256(manifest) or meta["checkpoint_sha256"] != sha256(checkpoint)
            or meta["mode"] != mode):
        raise ValueError(f"cache inputs changed: {directory}")
    return meta


def wait_for_preparation_worker(bundle):
    worker_path = bundle.with_name(f".{bundle.name}.worker.json")
    worker = read_status(worker_path)
    if bundle.exists() or worker.get("state") != "running":
        return False
    print(f"Waiting for the preparation worker; see {worker_path}", flush=True)
    while not bundle.exists() and worker.get("state") == "running":
        if (ROOT / "reports/local/training.pause").exists():
            write_status(STATUS_PATH, "paused")
            raise SystemExit("Training is paused by request.")
        write_status(STATUS_PATH, "waiting", stage="prepare_phone_data", bundle=str(bundle),
                     worker_heartbeat_age_seconds=round(max(0, time.time() - worker["updated_at"]), 1))
        time.sleep(2)
        worker = read_status(worker_path)
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pilot", action="store_true", help="24 train and 8 validation utterances")
    parser.add_argument("--epochs", type=int, default=8)
    parser.add_argument("--batch-size", type=int, help="default 4 for pilot, 32 for full data")
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cuda")
    parser.add_argument("--no-wandb", action="store_true")
    args = parser.parse_args()
    if (ROOT / "reports/local/training.pause").exists():
        write_status(STATUS_PATH, "paused")
        raise SystemExit("Training is paused by request. Resume after clearing reports/local/training.pause.")
    if args.epochs < 1 or (args.batch_size is not None and args.batch_size < 1):
        parser.error("epochs and batch size must be positive")
    if not args.no_wandb:
        load_environment()
        load_wandb_backend()
    os.chdir(ROOT)
    profile = "pilot" if args.pilot else "full"
    bundle = ROOT / f"data/phone_av_{profile}"
    visual = ROOT / f"data/visual_features_{profile}"
    features = ROOT / f"data/phone_av_features_{profile}"
    checkpoint = ROOT / "checkpoints/audio_visual.pt"
    frontend = ROOT / "checkpoints/oxford_visual_frontend.pt"
    archive = ROOT / "checkpoints/lrs2_lip_model.zip"
    if not frontend.exists():
        if not archive.is_file():
            raise FileNotFoundError(f"Download {SOURCE_URL} and save it to {archive}")
        subprocess.run(["bash", "scripts/install_visual_conversion.sh"], cwd=ROOT, check=True)
        conversion_python = ROOT / ".venv-visual-conversion/bin/python"
        conversion_args = []
        mouths = ROOT / "data/phone_av_pilot/mouth"
        example = next(mouths.glob("*.npy"), None)
        if example:
            conversion_args = ["--mouth", example]
        run_module("convert_visual_frontend", *conversion_args, python=conversion_python)
    partial = bundle.with_name(f".{bundle.name}.partial")
    observed_worker = wait_for_preparation_worker(bundle)
    if not observed_worker and not bundle.exists() and partial.exists():
        write_status(STATUS_PATH, "waiting", stage="prepare_phone_data", bundle=str(bundle))
        print(f"Waiting for ongoing preparation of {bundle}; see reports/local/prepare_av_full.log",
              flush=True)
        with bundle.with_name(f".{bundle.name}.lock").open("a+") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
    if not bundle.exists():
        preparation = ["--output", bundle, "--video-limit", -1, "--resume"]
        if args.pilot:
            preparation.extend(["--train-archive", "TS1.tar"])
        else:
            preparation.extend(["--train-limit", 0, "--validation-limit", 0,
                                "--min-seconds", 0, "--max-seconds", 0])
        run_module("preparation_worker", *preparation)
    labels = json.loads((bundle / "meta.json").read_text(encoding="utf-8"))
    if labels["mouth_crops"] != sum(labels["counts"].values()):
        raise ValueError("prepare mouth crops for every utterance before AV training")
    if not args.pilot and (labels["train_archives"] or labels["min_seconds"] or labels["max_seconds"]):
        raise ValueError("the full bundle must include all eligible training archives and durations")
    manifest = bundle / "manifest.jsonl"
    if not visual.exists():
        run_module("encode_visual_features", "--bundle", bundle, "--output", visual,
                   "--device", args.device)
    visual_meta = check_cache(visual, manifest, frontend, "oxford_visual")
    if not features.exists():
        run_module("encode_phone_features", "--bundle", bundle, "--output", features,
                   "--video-features", visual, "--device", args.device)
    feature_meta = check_cache(features, manifest, checkpoint, "av")
    if feature_meta["config_sha256"] != sha256(ROOT / "third_party/olkavs/configs/inference.yaml"):
        raise ValueError("the original model configuration changed after feature extraction")
    if feature_meta.get("visual_features") != visual_meta:
        raise ValueError("the AV feature cache uses different visual features")
    batch_size = args.batch_size if args.batch_size is not None else (4 if args.pilot else 32)
    training = ["--bundle", bundle, "--features", features, "--device", args.device,
                "--epochs", args.epochs, "--batch-size", batch_size]
    if not args.no_wandb:
        training.append("--wandb")
    run_module("train_phone_ctc", *training)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        write_status(STATUS_PATH, "paused")
        raise
    except Exception as error:
        previous = read_status(STATUS_PATH)
        write_status(STATUS_PATH, "failed", stage=previous.get("stage"), error=str(error))
        raise
    else:
        write_status(STATUS_PATH, "completed")
