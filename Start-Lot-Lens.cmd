@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 22 LTS or 24 LTS and reopen this file.
  pause
  exit /b 1
)
node.exe scripts\start.mjs
if errorlevel 1 goto failed
exit /b 0
:failed
echo Lot Lens could not start. Review the error above.
pause
exit /b 1
