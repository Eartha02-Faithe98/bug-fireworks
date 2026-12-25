@echo off
setlocal
rem Opens the big screen in full screen with sound already on (no click needed).
set "URL=https://bug-fireworks.clay-lab.workers.dev/"
if not "%~1"=="" set "URL=%~1"
set "APP="
for %%P in ("%ProgramFiles%\Google\Chrome\Application\chrome.exe" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" "%LocalAppData%\Google\Chrome\Application\chrome.exe" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe") do if not defined APP if exist "%%~P" set "APP=%%~P"
if not defined APP (
  echo Chrome or Edge was not found.
  pause
  exit /b 1
)
rem A separate profile keeps the same room and QR code every time.
start "" "%APP%" --user-data-dir="%LocalAppData%\bug-fireworks-screen" --no-first-run --no-default-browser-check --autoplay-policy=no-user-gesture-required --start-fullscreen --app="%URL%"
