#!/usr/bin/env bash
set -euo pipefail
repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd -- "$repo_root"
export UV_CACHE_DIR="$repo_root/.cache/uv"
conversion_python="$repo_root/.venv-visual-conversion/bin/python"
if [[ ! -x "$conversion_python" ]]; then
  uv venv --python "$repo_root/.venv-baseline/bin/python" "$repo_root/.venv-visual-conversion"
fi
# Reuse the same cached PyTorch build for CPU conversion and numerical comparison.
uv pip install --python "$conversion_python" "torch==2.7.1+cu128" \
  --extra-index-url https://download.pytorch.org/whl/cu128 \
  --index-strategy unsafe-best-match -r requirements/visual-conversion.txt
echo "Visual conversion environment ready: $conversion_python"
