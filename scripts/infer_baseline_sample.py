"""Run the official cached-feature AV sample; this is not a phoneme assessment."""

import argparse
import hashlib
import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path

from scripts.check_checkpoint import load_original_checkpoint
from scripts.verify_upstream import ROOT


def verify_sample_file(path, expected):
    data = path.read_bytes()
    blob = b"blob " + str(len(data)).encode() + b"\0" + data
    if (
        len(data) != expected["size_bytes"]
        or hashlib.sha1(blob).hexdigest() != expected["git_blob_sha1"]
    ):
        raise ValueError(f"official sample is incomplete or modified: {path.name}")


def infer(checkpoint, config_path, device_name, threads):
    import torch

    if threads < 1:
        raise ValueError("threads must be positive")
    torch.set_num_threads(threads)
    if device_name == "cuda" and not torch.cuda.is_available():
        raise RuntimeError(
            "CUDA unavailable in this process; use a regular WSL terminal or --device cpu"
        )
    device = torch.device(device_name)
    sample = json.loads((ROOT / "configs/baseline_sample.json").read_text(encoding="utf-8"))
    for name in ("video_features", "audio"):
        verify_sample_file(ROOT / sample[name]["path"], sample[name])
    cache = ROOT / ".cache/numba"
    cache.mkdir(parents=True, exist_ok=True)
    os.environ.setdefault("NUMBA_CACHE_DIR", str(cache))
    print("Loading the verified original AV-model...", flush=True)
    model, config, vocab, audit = load_original_checkpoint(checkpoint, config_path)
    if not audit["checkpoint_loaded"]:
        raise RuntimeError("checkpoint does not exactly match the original model")
    from avsr.utils.search import SearchSequence
    from vocabulary.utils import grp2char
    from dataset.dataset import AV_Dataset, AVcollator
    import Levenshtein

    rows = (ROOT / sample["reference_source"]).read_text(encoding="utf-8").splitlines()
    row = next(line.split("\t") for line in rows
               if line.split("\t")[0] == sample["video_features"]["upstream_path"])
    reference, reference_ids = row[2], row[3]
    if reference != sample["reference_text"]:
        raise ValueError("sample reference does not match pinned upstream metadata")
    dataset = AV_Dataset(
        video_paths=[str(ROOT / sample["video_features"]["path"])],
        audio_paths=[str(ROOT / sample["audio"]["path"])],
        korean_transcripts=[reference], transcripts=[reference_ids],
        sos_id=vocab["<sos>"], eos_id=vocab["<eos>"],
        raw_video=False, use_audio=True, use_video=True,
        audio_transform_method=config["audio_transform_method"],
        audio_sample_rate=config["audio_sample_rate"],
        audio_normalize=config["audio_normalize"], return_path=True,
    )
    batch = AVcollator(max_len=config["max_len"], raw_video=False, infer=True)([dataset[0]])
    video, audio, _, video_lengths, audio_lengths, _, _ = batch
    if not torch.isfinite(video).all() or not torch.isfinite(audio).all():
        raise ValueError("non-finite audio or video inputs")
    model = model.to(device).eval()
    video, audio = video.to(device), audio.to(device)
    video_lengths, audio_lengths = video_lengths.to(device), audio_lengths.to(device)
    search = SearchSequence(
        model, vocab_size=len(vocab), method=config["search_method"],
        pad_id=vocab["<pad>"], sos_id=vocab["<sos>"], eos_id=vocab["<eos>"],
        unk_id=vocab["<unk>"], max_len=config["max_len"], ctc_rate=config["ctc_rate"],
    )
    output = torch.full((1, config["max_len"]), vocab["<pad>"], device=device)
    lengths = torch.zeros(1, dtype=torch.long, device=device)
    shapes = {"video_input": list(video.shape), "audio_input": list(audio.shape)}

    def capture(name):
        def hook(module, inputs, value):
            tensor = value[0] if isinstance(value, tuple) else value
            shapes[name] = list(tensor.shape)
        return hook

    hooks = [model.encoder.register_forward_hook(capture("encoder_output")),
             model.medium.register_forward_hook(capture("fusion_projection_output"))]
    if device.type == "cuda":
        torch.cuda.reset_peak_memory_stats(device)
        torch.cuda.synchronize(device)
    print(f"Inferring official sample {sample['sample_id']} on {device}...", flush=True)
    start = time.perf_counter()
    try:
        with torch.inference_mode():
            # Same upstream decoder, ordinary buffers for a single process. This
            # bypasses only __call__'s shared-memory allocation, not decoding math.
            search._search_batch(
                video, video_lengths, audio, audio_lengths,
                beam_size=config["beam_size"], D_end=config["EndDetect_D"],
                M_end=config["EndDetect_M"], device=str(device), mp_num=1,
                shared_outputs=[output, lengths],
            )
        if device.type == "cuda":
            torch.cuda.synchronize(device)
    finally:
        for hook in hooks:
            hook.remove()
    elapsed = time.perf_counter() - start
    id_to_char = {value: key for key, value in vocab.items()}
    tokens = []
    for token in output[0, :int(lengths[0].item())].tolist():
        if token == vocab["<eos>"]:
            break
        if token not in {vocab["<pad>"], vocab["<sos>"], vocab["<unk>"]}:
            tokens.append(id_to_char[token])
    prediction = grp2char("".join(tokens))
    duration = int(audio_lengths[0].item()) / config["audio_sample_rate"]
    return {
        "collected_at": datetime.now(timezone.utc).isoformat(),
        "sample_id": sample["sample_id"], "upstream_commit": audit["upstream_commit"],
        "torch_version": torch.__version__, "device": str(device),
        "checkpoint_sha256": audit["checkpoint_sha256"], "checkpoint_loaded": True,
        "reference_text": reference, "prediction": prediction,
        "matches_reference": prediction == reference,
        "character_error_rate_including_spaces": (
            Levenshtein.distance(reference, prediction) / len(reference)
        ),
        "prediction_trimmed": prediction.strip(),
        "matches_reference_after_trimming": prediction.strip() == reference.strip(),
        "character_error_rate_after_trimming": (
            Levenshtein.distance(reference.strip(), prediction.strip()) / len(reference.strip())
        ),
        "additional_comparison_normalization": "strip outer whitespace; raw prediction preserved",
        "inference_completed": True, "single_sample_smoke_passed": bool(prediction),
        "full_inference_reproduction_complete": False,
        "phoneme_assessment_validated": False, "shapes": shapes,
        "audio_duration_sec": duration, "inference_sec": elapsed,
        "real_time_factor": elapsed / duration,
        "gpu_peak_allocated_mib": torch.cuda.max_memory_allocated(device) / 1024**2
        if device.type == "cuda" else None,
        "decoder_adapter": "upstream SearchSequence._search_batch; no shared-memory allocation",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkpoint", type=Path, default=ROOT / "checkpoints/audio_visual.pt")
    parser.add_argument(
        "--config", type=Path, default=ROOT / "third_party/olkavs/configs/inference.yaml"
    )
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cuda")
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--wandb", action="store_true", help="publish measured baseline metrics")
    parser.add_argument("--output", type=Path, default=ROOT / "reports/local/baseline_sample.json")
    args = parser.parse_args()
    try:
        report = infer(args.checkpoint, args.config, args.device, args.threads)
    except Exception as exc:
        report = {"inference_completed": False, "single_sample_smoke_passed": False,
                  "error_type": type(exc).__name__, "error": str(exc)}
    tracking_failed = False
    if args.wandb and report["inference_completed"]:
        try:
            from scripts.experiment_tracking import ExperimentTracker
            tracker = ExperimentTracker(stage="baseline-inference", config={
                key: report[key] for key in (
                    "sample_id", "torch_version", "device", "checkpoint_sha256",
                    "upstream_commit", "reference_text", "prediction",
                    "additional_comparison_normalization",
                )
            })
            try:
                tracker.log({f"baseline/{key}": report[key] for key in (
                    "character_error_rate_including_spaces", "character_error_rate_after_trimming",
                    "inference_sec", "audio_duration_sec", "real_time_factor",
                    "single_sample_smoke_passed", "matches_reference_after_trimming",
                )})
                url, mode = tracker.url, tracker.mode
            except Exception:
                tracker.finish(exit_code=1)
                raise
            tracker.finish()
            report["tracking"] = {"mode": mode, "url": url, "status": "finished"}
        except Exception as exc:
            tracking_failed = True
            report["tracking"] = {"status": "failed", "error": str(exc)}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["single_sample_smoke_passed"] and not tracking_failed else 1


if __name__ == "__main__":
    raise SystemExit(main())
