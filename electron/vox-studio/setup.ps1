param([string]$Runtime = "$env:LOCALAPPDATA\VoxStudio\runtime")
$ErrorActionPreference = "Stop"
if (-not (Test-Path "$Runtime\Scripts\python.exe")) {
  & py -3.12 -m venv $Runtime
  if ($LASTEXITCODE) { throw "Install 64-bit Python 3.12 with the Windows launcher." }
}
$exe = Join-Path $Runtime 'Scripts\python.exe'
& $exe -m pip install --no-cache-dir --only-binary=:all: numpy==1.26.4 onnxruntime==1.20.1 imageio-ffmpeg==0.6.0
if ($LASTEXITCODE) { throw "Dependency installation failed. Check available space and internet access." }
'{"action":"check"}' | & $exe -I -B "$PSScriptRoot\engine.py"
if ($LASTEXITCODE) { throw "Engine startup failed. Check Microsoft Visual C++ x64 runtime." }
