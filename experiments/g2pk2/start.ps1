param(
    [ValidateRange(1024,65535)][int]$Port = 8774,
    [string]$Python,
    [string]$RunDir,
    [string]$TransferDir,
    [switch]$LocalMedia
)
$ErrorActionPreference = "Stop"
if (!$Python) {
    $Python = Join-Path $PSScriptRoot ".local/venv/Scripts/python.exe"
    if (!(Test-Path -LiteralPath $Python)) {
        py -3.12 -m venv (Join-Path $PSScriptRoot ".local/venv")
        if ($LASTEXITCODE) { throw "Python 3.12 venv creation failed" }
    }
    $req = Join-Path $PSScriptRoot "requirements.txt"
    & $Python -m pip install -r $req --disable-pip-version-check
    if ($LASTEXITCODE) { throw "Dependency installation failed" }
}
if ($RunDir) { $env:MALBOM_RUN_DIR = (Resolve-Path -LiteralPath $RunDir).Path }
if ($TransferDir) { $env:MALBOM_TRANSFER = (Resolve-Path -LiteralPath $TransferDir).Path }
$env:MALBOM_LOCAL_MEDIA = if ($LocalMedia) { "1" } else { "0" }
$env:MALBOM_LABEL_PORT = [string]$Port
if ($LocalMedia) {
    foreach ($name in @("audio_visual.pt", "oxford_visual_frontend.pt")) {
        $base = if ($env:MALBOM_TRANSFER) { $env:MALBOM_TRANSFER } else { Join-Path $PSScriptRoot "../.." }
        if (!(Test-Path -LiteralPath (Join-Path $base "checkpoints/$name"))) { throw "Missing checkpoint: $name. Set -TransferDir." }
    }
}
Write-Host "MalBom local lab: http://127.0.0.1:$Port/"
& $Python -B -u (Join-Path $PSScriptRoot "webtest/server.py")
exit $LASTEXITCODE
