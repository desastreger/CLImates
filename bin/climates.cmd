@echo off
setlocal
set "APP_DIR=%~dp0.."
if "%~1"=="--remote-only" (
  shift
  node "%APP_DIR%\src\remote-headless.js" %*
  exit /b %ERRORLEVEL%
)
call "%APP_DIR%\node_modules\.bin\electron.cmd" "%APP_DIR%" %*
