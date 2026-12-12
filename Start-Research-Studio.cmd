@echo off
setlocal
cd /d "%~dp0"
if errorlevel 1 (
  echo Could not open the Research Studio folder. Extract the complete project and try again.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo Research Studio requires Node.js 22 or newer, including npm.
  echo Install Node.js, then double-click this file again.
  pause
  exit /b 1
)
node "%~dp0scripts\start-studio.mjs" %*
set "studio_exit=%errorlevel%"
if not "%studio_exit%"=="0" (
  echo.
  echo Research Studio did not start successfully. Follow the instructions above.
  pause
)
exit /b %studio_exit%
