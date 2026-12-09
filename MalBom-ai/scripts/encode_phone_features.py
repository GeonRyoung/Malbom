"""Cache one frozen OLKAVS feature sequence per prepared utterance."""

import argparse
import json
import tempfile
from collections import Counter
from pathlib import Path

import numpy as np
import soundfile as sf
import torch

from scripts.check_checkpoint import load_original_checkpoint, sha256
from scripts.prepare_phone_data import video_frame_bounds
from scripts.verify_upstream import ROOT


def encode(args):
    if args.output.exists():
        raise FileExistsError(f"feature directory already exists: {args.output}")
    torch.set_num_threads(args.threads)
    device = torch.device(args.device)
    if device.type == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("CUDA is unavailable in this process")
    manifest = args.bundle / "manifest.jsonl"
    rows = [json.loads(line) for line in manifest.read_text(encoding="utf-8").splitlines()]
    if not rows or len({row["id"] for row in rows}) != len(rows):
        raise ValueError("expected a nonempty manifest with unique utterance IDs")
    if {row["split"] for row in rows} not in ({"train", "validation"}, {"test"}):
        raise ValueError("encode either train/validation or a separate test-only bundle")
    visual_meta = None
    if args.video_features and (args.video_features / "meta.json").is_file():
        visual_meta = json.loads((args.video_features / "meta.json").read_text(encoding="utf-8"))
        if visual_meta["manifest_sha256"] != sha256(manifest) or visual_meta["feature_dim"] != 512:
            raise ValueError("visual features were generated for a different utterance manifest")
    model, config, _, audit = load_original_checkpoint(args.checkpoint, args.config)
    if not audit["checkpoint_loaded"]:
        raise ValueError("the AV checkpoint did not match the original architecture")
    if args.video_features:
        model.encoder.to(device).eval()
        model.medium.to(device).eval()
    else:
        model.encoder.audio_model.to(device).eval()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.output.parent, prefix=".phone-features-") as temp:
        directory = Path(temp) / "features"
        directory.mkdir()
        with torch.inference_mode():
            for index, row in enumerate(rows, start=1):
                sample_id = row["id"]
                if Path(sample_id).name != sample_id or sample_id in {".", ".."}:
                    raise ValueError(f"invalid utterance ID: {sample_id}")
                samples, sample_rate = sf.read(args.bundle / row["audio_path"], dtype="float32")
                if sample_rate != config["audio_sample_rate"] or samples.ndim != 1:
                    raise ValueError(f"unexpected waveform shape or rate: {sample_id}")
                if len(samples) != row["audio_samples"] or not np.isfinite(samples).all():
                    raise ValueError(f"waveform does not match the manifest: {sample_id}")
                if config["audio_normalize"]:
                    std = float(samples.std())
                    if std <= 1e-6:
                        raise ValueError(f"constant waveform: {sample_id}")
                    samples = (samples - samples.mean()) / std
                audio = torch.from_numpy(samples)[None, None].to(device)
                audio_lengths = torch.tensor([len(samples)], device=device)
                if args.video_features:
                    features = np.load(args.video_features / f"{sample_id}.npy", allow_pickle=False)
                    start, end = video_frame_bounds(row)
                    expected_frames = end - start
                    if (features.shape != (expected_frames, config["front_dim"])
                            or not np.isfinite(features).all()):
                        raise ValueError(f"video feature shape or values do not match {sample_id}")
                    video = torch.from_numpy(features.astype(np.float32))[None].to(device)
                    video_lengths = torch.tensor([len(features)], device=device)
                    encoded = model.medium(model.encoder(video, video_lengths, audio, audio_lengths))
                else:
                    encoded = model.encoder.audio_model(None, None, audio, audio_lengths)
                matrix = encoded[0].cpu().numpy()
                if matrix.ndim != 2 or matrix.shape[1] != config["encoder_d_model"]:
                    raise ValueError(f"unexpected encoder shape for {sample_id}: {matrix.shape}")
                if not np.isfinite(matrix).all():
                    raise ValueError(f"non-finite encoder features for {sample_id}")
                np.save(directory / f"{sample_id}.npy", matrix, allow_pickle=False)
                if index == len(rows) or index % 10 == 0:
                    print(f"Encoded {index}/{len(rows)} utterances", flush=True)
        meta = {
            "mode": "av" if args.video_features else "audio",
            "checkpoint_sha256": audit["checkpoint_sha256"],
            "config_sha256": audit["config_sha256"],
            "manifest_sha256": sha256(manifest),
            "feature_dim": config["encoder_d_model"],
            "counts": dict(Counter(row["split"] for row in rows)),
            "device": str(device),
        }
        if visual_meta:
            meta["visual_features"] = visual_meta
        (directory / "meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
        directory.rename(args.output)
    return meta


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--checkpoint", type=Path, default=ROOT / "checkpoints/audio_visual.pt")
    parser.add_argument("--config", type=Path,
                        default=ROOT / "third_party/olkavs/configs/inference.yaml")
    parser.add_argument("--video-features", type=Path, help="aligned external [T, 512] NPY files")
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cuda")
    parser.add_argument("--threads", type=int, default=4)
    print(json.dumps(encode(parser.parse_args()), indent=2))


if __name__ == "__main__":
    main()
