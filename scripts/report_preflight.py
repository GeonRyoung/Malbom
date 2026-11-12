"""Publish actual setup and inventory statistics; does not invent training curves."""

import argparse
import json
from pathlib import Path

from scripts.experiment_tracking import ExperimentTracker
from scripts.preflight import collect
from scripts.verify_upstream import ROOT


def inventory_metrics(report):
    values = {
        "data/archive_count": len(report["archives"]),
        "data/missing_archive_count": len(report["missing_archives"]),
        "data/archives_with_header_errors": sum(
            bool(a["header_errors"]) for a in report["archives"]
        ),
        "data/speaker_overlap_count": len(report["speaker_overlap"]),
        "data/recording_overlap_count": len(report["recording_overlap"]),
        "data/source_bytes": sum(a["size_bytes"] for a in report["archives"]
                                 if a["archive"][1] == "S"),
    }
    for split in ("train", "validation", "test"):
        for archive_kind, token in (("source", "S"), ("label", "L")):
            archives = [a for a in report["archives"]
                        if a["split"] == split and a["archive"][1] == token]
            speakers = {s for a in archives for s in a["speakers_from_filenames"]}
            values[f"data/{split}/{archive_kind}_speaker_count"] = len(speakers)
            for gender in ("F", "M"):
                values[f"data/{split}/{archive_kind}_{gender}_file_count"] = sum(
                    a["gender_file_counts"].get(gender, 0) for a in archives
                )
    return values


def publish(*, inventory_path=None, mode=None):
    environment = collect()
    path = inventory_path or ROOT / "reports/local/data_inventory.json"
    inventory = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else None
    config = {"run_kind": "preflight", "upstream_commit": environment["upstream"]["commit"],
              "packages": environment["distributions"], "inference_reproduced": False}
    if inventory:
        config.update(inventory_collected_at=inventory["collected_at"],
                      inventory_updated_at=inventory.get("updated_at"),
                      inventory_identity_basis=inventory["identity_basis"])
    checkpoint_path = ROOT / "configs/checkpoints.json"
    if checkpoint_path.is_file():
        checkpoint = json.loads(checkpoint_path.read_text(encoding="utf-8"))
        config.update(checkpoint_sha256=checkpoint["sha256"],
                      checkpoint_loaded=checkpoint["checkpoint_loaded"])
    values = {
        "setup/upstream_files_checked": environment["upstream"]["files_checked"],
        "setup/upstream_error_count": len(environment["upstream"]["errors"]),
        "setup/gpu_query_succeeded": int(environment["gpu"]["status"] == "queried"),
        "setup/torch_installed": int(environment["distributions"]["torch"] is not None),
    }
    if inventory:
        values.update(inventory_metrics(inventory))
    tracker = ExperimentTracker(stage="preflight", config=config, name="setup-and-data", mode=mode)
    try:
        tracker.log(values)
        result = {"mode": tracker.mode, "url": tracker.url,
                  "cloud_run_created": tracker.mode == "online",
                  "local_history": str(tracker.history)}
    except Exception:
        tracker.finish(exit_code=1)
        raise
    tracker.finish()
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inventory", type=Path)
    parser.add_argument("--mode", choices=("online", "offline"))
    args = parser.parse_args()
    result = publish(inventory_path=args.inventory, mode=args.mode)
    path = ROOT / "reports/local/wandb_preflight.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
