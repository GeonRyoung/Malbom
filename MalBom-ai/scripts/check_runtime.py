"""Verify installed packages and run a real tensor operation on available devices."""

import argparse
import importlib.metadata
import json
import sys
from pathlib import Path


def validate_versions(torch_version, audio_version, expected=None):
    actual = torch_version.split("+")[0]
    audio = audio_version.split("+")[0]
    if actual != audio:
        raise RuntimeError("torch and torchaudio releases must match")
    if actual not in {"2.2.2", "2.7.1"}:
        raise RuntimeError("Expected a recorded project profile: torch 2.2.2 or 2.7.1")
    if expected and actual != expected:
        raise RuntimeError(f"Expected torch {expected}, found {torch_version}")


def check(expected=None):
    import numpy as np
    import torch
    import torchaudio

    packages = {}
    for name in ("wandb", "jupyterlab", "ipykernel"):
        try:
            packages[name] = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            packages[name] = None
    result = {
        "python": sys.version, "torch": torch.__version__,
        "torchaudio": torchaudio.__version__, "numpy": np.__version__,
        "cuda_build": torch.version.cuda, "cuda_available": torch.cuda.is_available(),
        "cuda_operation_passed": False, "devices": [],
        "packages": packages,
    }
    validate_versions(torch.__version__, torchaudio.__version__, expected)
    if np.__version__.split(".")[0] != "1":
        raise RuntimeError("Baseline requires NumPy < 2")
    # Exercise the NumPy bridge too; import success alone is insufficient.
    tensor = torch.from_numpy(np.array([1.0, 2.0], dtype=np.float32))
    if tensor.square().sum().item() != 5.0:
        raise RuntimeError("CPU tensor smoke check failed")
    result["cpu_operation_passed"] = True
    if result["cuda_available"]:
        try:
            result["compiled_cuda_architectures"] = torch.cuda.get_arch_list()
            for index in range(torch.cuda.device_count()):
                device = torch.device(f"cuda:{index}")
                info = torch.cuda.get_device_properties(index)
                result["devices"].append({
                    "name": info.name, "vram_bytes": info.total_memory,
                    "compute_capability": [info.major, info.minor],
                })
                value = tensor.to(device).square().sum().item()
                torch.cuda.synchronize(device)
                if value != 5.0:
                    raise RuntimeError(f"CUDA tensor check failed on {device}")
            result["cuda_operation_passed"] = True
        except Exception as exc:
            result["cuda_error"] = str(exc)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--expect-torch", choices=("2.2.2", "2.7.1"))
    parser.add_argument("--require-cuda", action="store_true")
    args = parser.parse_args()
    try:
        result = check(expected=args.expect_torch)
    except Exception as exc:
        result = {"cpu_operation_passed": False, "error": str(exc)}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n",
                           encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False, indent=2))
    passed = result["cpu_operation_passed"] and (
        not args.require_cuda or result.get("cuda_operation_passed", False)
    )
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
