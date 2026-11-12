"""Extract aligned 512-dimensional Oxford visual features from prepared mouth clips."""

import argparse
import json
import tempfile
from collections import Counter
from pathlib import Path

import numpy as np
import torch

from scripts.check_checkpoint import sha256
from scripts.prepare_phone_data import video_frame_bounds
from scripts.verify_upstream import ROOT
from scripts.visual_frontend import PREPROCESSING, VisualFrontend


def encode(args):
    if args.output.exists():
        raise FileExistsError(f"visual feature directory already exists: {args.output}")
    if args.frame_batch_size < 1 or args.threads < 1:
        raise ValueError("frame batch size and threads must be positive")
    torch.set_num_threads(args.threads)
    device = torch.device(args.device)
    if device.type == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("CUDA is unavailable in this process")
    payload = torch.load(args.checkpoint, map_location="cpu", weights_only=True)
    meta = payload["meta"]
    if (meta.get("format") != "oxford_visual_frontend_v1" or not meta.get("parity_passed")
            or meta.get("preprocessing") != PREPROCESSING):
        raise ValueError("convert and verify the Oxford frontend before extracting features")
    model = VisualFrontend()
    model.load_state_dict(payload["state_dict"], strict=True)
    model.to(device).eval()
    manifest = args.bundle / "manifest.jsonl"
    rows = [json.loads(line) for line in manifest.read_text(encoding="utf-8").splitlines()]
    if not rows or len({row["id"] for row in rows}) != len(rows):
        raise ValueError("expected a nonempty manifest with unique utterance IDs")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.output.parent, prefix=".visual-features-") as temp:
        directory = Path(temp) / "features"
        directory.mkdir()
        with torch.inference_mode():
            for index, row in enumerate(rows, start=1):
                sample_id = row["id"]
                if Path(sample_id).name != sample_id or sample_id in {".", ".."}:
                    raise ValueError(f"invalid utterance ID: {sample_id}")
                if not row.get("mouth_frames_path"):
                    raise ValueError(f"mouth crop is missing: {sample_id}")
                frames = np.load(args.bundle / row["mouth_frames_path"], allow_pickle=False)
                start, end = video_frame_bounds(row)
                expected = end - start
                if (frames.shape != (expected, 96, 96) or frames.dtype != np.uint8
                        or row.get("mouth_frames", expected) != expected):
                    raise ValueError(f"mouth frames disagree with the manifest: {sample_id}")
                matrix = model(torch.from_numpy(frames).to(device), args.frame_batch_size).cpu().numpy()
                if matrix.shape != (expected, 512) or not np.isfinite(matrix).all():
                    raise ValueError(f"invalid visual features: {sample_id}")
                np.save(directory / f"{sample_id}.npy", matrix, allow_pickle=False)
                if index == len(rows) or index % 10 == 0:
                    print(f"Visual features {index}/{len(rows)} utterances", flush=True)
        report = {
            "mode": "oxford_visual",
            "feature_dim": 512,
            "checkpoint_sha256": sha256(args.checkpoint),
            "frontend": meta,
            "manifest_sha256": sha256(manifest),
            "counts": dict(Counter(row["split"] for row in rows)),
            "device": str(device),
        }
        (directory / "meta.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        directory.rename(args.output)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--checkpoint", type=Path, default=ROOT / "checkpoints/oxford_visual_frontend.pt")
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cuda")
    parser.add_argument("--frame-batch-size", type=int, default=32)
    parser.add_argument("--threads", type=int, default=4)
    print(json.dumps(encode(parser.parse_args()), indent=2))


if __name__ == "__main__":
    main()
