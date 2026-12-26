@echo off
setlocal
cd /d "%~dp0"
echo This optional setup installs missing Tesseract and Poppler tools via WinGet and adds them to your user PATH.
echo It can prompt for installation permissions. Close Lot Lens before continuing.
choice /C YN /M "Install missing OCR tools"
if errorlevel 2 exit /b 0
powershell.exe -NoProfile -File "%~dp0scripts\repair-ocr.ps1"
if errorlevel 1 echo Setup failed. Ask IT to install Tesseract and Poppler.
pause
