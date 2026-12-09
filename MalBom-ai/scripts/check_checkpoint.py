"""Build the original vocabulary model and require an exact checkpoint match.

No automatic prefix removal, incompatible head skipping, or unsafe pickle fallback.
This audit does not run inference or claim pronunciation assessment capability.
"""

import argparse
import csv
import hashlib
import json
import sys
from collections.abc import Mapping
from datetime import datetime, timezone
from pathlib import Path

from scripts.verify_upstream import ROOT, verify

MODEL_KEYS = (
    "architecture", "loss_fn", "front_dim", "encoder_n_layer", "encoder_d_model",
    "encoder_n_head", "encoder_ff_dim", "encoder_dropout_p", "decoder_n_layer",
    "decoder_d_model", "decoder_n_head", "decoder_ff_dim", "decoder_dropout_p",
)


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def compare_states(expected, actual):
    missing = sorted(set(expected) - set(actual))
    unexpected = sorted(set(actual) - set(expected))
    mismatches = []
    for key in sorted(set(expected) & set(actual)):
        expected_shape = list(expected[key].shape)
        actual_shape = list(actual[key].shape) if hasattr(actual[key], "shape") else None
        if actual_shape != expected_shape:
            mismatches.append({"key": key, "expected": expected_shape, "actual": actual_shape})
    return {"missing_keys": missing, "unexpected_keys": unexpected,
            "shape_mismatches": mismatches,
            "compatible": not (missing or unexpected or mismatches)}


def load_original_vocab(path):
    # Upstream CSV starts with a UTF-8 BOM. Keep upstream bytes unchanged.
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        if not {"id", "char"}.issubset(reader.fieldnames or []):
            raise ValueError("original vocabulary CSV must have id,char columns")
        rows = list(reader)
    vocab = {row["char"]: int(row["id"]) for row in rows}
    if len(rows) != len(vocab) or sorted(vocab.values()) != list(range(len(vocab))):
        raise ValueError("original vocabulary IDs must be unique and contiguous")
    if not {"<pad>", "<sos>", "<eos>", "<unk>"}.issubset(vocab):
        raise ValueError("original vocabulary is missing required special tokens")
    return vocab


def load_original_checkpoint(checkpoint, config_path):
    upstream = verify()
    if upstream["errors"]:
        raise ValueError("upstream snapshot has missing or modified files; run verify_upstream")
    if not checkpoint.is_file():
        raise ValueError(f"checkpoint does not exist: {checkpoint}")
    import torch
    import yaml

    config = yaml.safe_load(config_path.read_text(encoding="utf-8"))
    if config["architecture"] != "audio_visual" or config["tokenize_unit"] != "grapheme":
        raise ValueError(
            "this first baseline audit requires audio_visual + original grapheme vocabulary"
        )
    if config["raw_video"] is not False:
        raise ValueError("first baseline audit uses cached visual features (raw_video: false)")
    upstream_root = ROOT / "third_party/olkavs"
    vocab_path = upstream_root / "vocabulary/kor_grapheme.csv"
    vocab = load_original_vocab(vocab_path)
    sys.path.insert(0, str(upstream_root))
    from avsr.utils.model_builder import build_model

    model = build_model(
        vocab_size=len(vocab), pad_id=vocab["<pad>"], pass_visual_frontend=True,
        verbose=False, **{key: config[key] for key in MODEL_KEYS},
    )
    # CPU audit works independently of CUDA availability. No unsafe fallback.
    state = torch.load(checkpoint, map_location="cpu", weights_only=True)
    container = "plain_state_dict"
    if isinstance(state, Mapping) and isinstance(state.get("state_dict"), Mapping):
        state = state["state_dict"]
        container = "state_dict"
    if not isinstance(state, Mapping) or not all(isinstance(key, str) for key in state):
        raise ValueError("expected a state_dict or a mapping with a state_dict field")
    result = compare_states(model.state_dict(), state)
    if result["compatible"]:
        model.load_state_dict(state, strict=True)
        model.eval()
    report = {
        "collected_at": datetime.now(timezone.utc).isoformat(),
        "upstream_commit": upstream["commit"], "torch_version": torch.__version__,
        "checkpoint": str(checkpoint), "checkpoint_sha256": sha256(checkpoint),
        "config": str(config_path), "config_sha256": sha256(config_path),
        "vocab_sha256": sha256(vocab_path), "vocab_size": len(vocab),
        "container": container, "expected_key_count": len(model.state_dict()),
        "checkpoint_key_count": len(state), **result,
        "checkpoint_loaded": result["compatible"], "inference_reproduced": False,
    }
    return model, config, vocab, report


def audit(checkpoint, config_path):
    return load_original_checkpoint(checkpoint, config_path)[3]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkpoint", type=Path, required=True)
    parser.add_argument(
        "--config", type=Path, default=ROOT / "third_party/olkavs/configs/inference.yaml"
    )
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        report = audit(args.checkpoint, args.config)
    except Exception as exc:
        report = {"checkpoint_loaded": False, "inference_reproduced": False,
                  "error_type": type(exc).__name__, "error": str(exc)}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["checkpoint_loaded"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
