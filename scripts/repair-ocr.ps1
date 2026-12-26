# Repair Tesseract + Poppler on Windows and register binaries for the current user.
# Run from the project directory. Requires internet access and Windows Package Manager.
param([switch]$SkipInstall)
$ErrorActionPreference='Stop'
if (-not $IsWindows -and $PSVersionTable.PSEdition -eq 'Core') { throw 'This installer is intended for Windows.' }
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
function Find-Tool([string]$exe) {
  $found = Get-Command $exe -ErrorAction SilentlyContinue
  if ($found) { return $found.Source }
  $standard = @(
    "$env:ProgramFiles\Tesseract-OCR",
    "$env:ProgramFiles\Poppler\Library\bin",
    "$env:ProgramFiles\poppler\Library\bin",
    "$env:LOCALAPPDATA\Programs\Tesseract-OCR",
    'C:\poppler\Library\bin',
    'C:\tools\poppler\Library\bin'
  )
  foreach ($d in $standard) { if (Test-Path (Join-Path $d $exe)) { return (Join-Path $d $exe) } }
  $packages = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages'
  if (Test-Path $packages) {
    $top = Get-ChildItem $packages -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'tesseract|poppler' }
    foreach ($folder in $top) {
      $hit = Get-ChildItem $folder.FullName -Recurse -Filter $exe -File -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($hit) { return $hit.FullName }
    }
  }
  return $null
}
function Install-Winget([string]$id) {
  Write-Host "Installing $id ..." -ForegroundColor Cyan
  & winget install --id $id -e --accept-package-agreements --accept-source-agreements
  if ($LASTEXITCODE -ne 0) { Write-Warning "winget returned $LASTEXITCODE for $id. It may be already installed; checking next." }
}
if (-not $SkipInstall) {
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { throw 'winget is not installed. Install App Installer from Microsoft Store or download Tesseract/Poppler manually.' }
  if (-not (Find-Tool 'tesseract.exe')) { Install-Winget 'UB-Mannheim.TesseractOCR' }
  if (-not (Find-Tool 'pdftoppm.exe') -or -not (Find-Tool 'pdftotext.exe')) { Install-Winget 'oschwartz10612.Poppler' }
}
$names=@('tesseract.exe','pdftoppm.exe','pdftotext.exe')
$paths=@{}
foreach ($n in $names) {
  $location=Find-Tool $n
  if ($location) { $paths[$n]=$location; Write-Host "FOUND: $location" -ForegroundColor Green }
  else { Write-Warning "MISSING: $n" }
}
$addDirs = @($paths.Values | ForEach-Object { Split-Path $_ -Parent } | Select-Object -Unique)
$currentUserPath=[Environment]::GetEnvironmentVariable('Path','User')
$pieces=@($currentUserPath -split ';' | Where-Object { $_ })
foreach ($d in $addDirs) {
  if ($pieces -notcontains $d) { $pieces += $d; Write-Host "Adding to User PATH: $d" }
  if (($env:Path -split ';') -notcontains $d) { $env:Path="$d;$env:Path" }
}
[Environment]::SetEnvironmentVariable('Path', ($pieces -join ';'), 'User')
Write-Host '\nChecking executable versions...' -ForegroundColor Cyan
foreach ($n in $names) {
  if ($paths.ContainsKey($n)) {
    try { & $paths[$n] --version 2>&1 | Select-Object -First 2 } catch { Write-Warning "Unable to run $n : $_" }
  }
}
Set-Location $root
Write-Host '\nRunning project diagnostics...' -ForegroundColor Cyan
if ((Get-Command node -ErrorAction SilentlyContinue) -and (Test-Path 'scripts/doctor.mjs')) { & node scripts/doctor.mjs }
if ($paths.Count -lt 3) { Write-Warning 'One or more OCR tools are still missing. Unverified PDFs go to Manual Review.' }
Write-Host 'OCR repair finished. Restart 6 Field Lot Lens (and PowerShell if needed).' -ForegroundColor Green
