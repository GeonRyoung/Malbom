param([string]$RunDir = 'reports/local/phone_ctc_20261111T092359542177Z')
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$python = Join-Path $repo '.venv-camera/Scripts/python.exe'
if (!(Test-Path -LiteralPath $python)) { throw 'Create .venv-camera and install requirements/camera-cpu.txt plus PyTorch first. See CAMERA_PIPELINE.md.' }
Push-Location $repo
try {
    & $python -m scripts.camera_preflight --run-dir $RunDir
    if ($LASTEXITCODE -ne 0) { throw 'Camera assets or dependencies are missing. No synthetic fallback is used.' }
    & $python -u -m scripts.phone_lab --device cpu --run-dir $RunDir
} finally { Pop-Location }
