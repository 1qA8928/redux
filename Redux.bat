@echo off
REM Redux desktop app — double-click to run. Serves the demo project and
REM opens the dashboard in its own window. Close the window to stop.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [redux] Node.js not found. Install Node 18+ from https://nodejs.org then double-click again.
  pause
  exit /b 1
)
node src\desktop.js --repo="%~dp0demo-project"
if errorlevel 1 pause
