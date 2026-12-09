#!/usr/bin/env bash
# Run from a regular WSL terminal with network access.
set -euo pipefail
repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd -- "$repo_root"
export UV_CACHE_DIR="$repo_root/.cache/uv"
export UV_PYTHON_INSTALL_DIR="$repo_root/.cache/python"
wheel_index="https://download.pytorch.org/whl/cu128"
torch_version="2.7.1"
requirements_file="requirements/development.txt"
require_cuda=true
if [[ "${1:-}" == "--cpu" ]]; then
  wheel_index="https://download.pytorch.org/whl/cpu"
  torch_version="2.2.2"
  requirements_file="requirements/development-legacy.txt"
  require_cuda=false
elif [[ "${1:-}" == "--legacy" ]]; then
  wheel_index="https://download.pytorch.org/whl/cu121"
  torch_version="2.2.2"
  requirements_file="requirements/development-legacy.txt"
  require_cuda=false
elif [[ -n "${1:-}" ]]; then
  echo "Usage: bash scripts/install_baseline.sh [--cpu|--legacy]" >&2
  exit 2
fi
if ! command -v uv >/dev/null 2>&1; then
  echo "uv is required in this WSL terminal." >&2
  exit 1
fi
if [[ ! -x .venv-baseline/bin/python ]]; then
  uv venv --python 3.10 .venv-baseline
fi
baseline_python="$repo_root/.venv-baseline/bin/python"
"$baseline_python" -c 'import sys; assert sys.version_info[:2] == (3, 10), "Expected Python 3.10"'
uv pip install --python "$baseline_python" \
  "torch==$torch_version" "torchaudio==$torch_version" --index-url "$wheel_index"
uv pip install --python "$baseline_python" -r "$requirements_file"
mkdir -p reports/local
uv pip freeze --python "$baseline_python" > reports/local/baseline_packages.txt
runtime_args=(--output reports/local/runtime.json --expect-torch "$torch_version")
if [[ "$require_cuda" == true ]]; then
  runtime_args+=(--require-cuda)
fi
"$baseline_python" -m scripts.check_runtime "${runtime_args[@]}"
# Keep the kernel specification inside this environment, not the global account.
"$baseline_python" -m ipykernel install --sys-prefix \
  --name malbom-baseline --display-name "MalBom OLKAVS (Python 3.10)"
"$baseline_python" -m scripts.preflight --output reports/local/baseline_environment.json
if [[ -f checkpoints/audio_visual.pt ]]; then
  "$baseline_python" -m scripts.check_checkpoint \
    --checkpoint checkpoints/audio_visual.pt --output reports/local/checkpoint_audit.json
fi
echo "Environment setup finished. Select .venv-baseline/bin/python in VS Code."
echo "For W&B, run: .venv-baseline/bin/python -m wandb login"
