@echo off
REM DAAK Duffy worker launcher (project-relative — no hardcoded project path).
REM
REM Project root is derived from this file's location:
REM   <root>\.agent-bridge\tools\daak-duffy-worker.cmd  ->  <root>
REM
REM HERMES_HOME must point at the real Hermes home so the worker opens the SAME
REM queue DB the Hermes session writes to (the plugin defaults to ~/.hermes).
REM
REM Proxy: Google endpoints are unreachable without it on this network. agy is a
REM Go binary and honours HTTP(S)_PROXY, which it inherits from this process.
REM 7897 = local Clash/mihomo mixed port; change it here if your proxy moves.
setlocal
set "HERMES_HOME=%LOCALAPPDATA%\hermes"
for %%I in ("%~dp0..\..") do set "DUET_PROJECT_ROOT=%%~fI"
set "PYTHONIOENCODING=utf-8"

set "HTTP_PROXY=http://127.0.0.1:7897"
set "HTTPS_PROXY=http://127.0.0.1:7897"
set "ALL_PROXY=http://127.0.0.1:7897"
set "NO_PROXY=127.0.0.1,localhost,::1"
set "http_proxy=%HTTP_PROXY%"
set "https_proxy=%HTTPS_PROXY%"
set "no_proxy=%NO_PROXY%"

set "PLUGIN=%LOCALAPPDATA%\hermes\plugins\daak-duffy"

cd /d "%PLUGIN%" || exit /b 1
echo [duffy] %DATE% %TIME% HERMES_HOME=%HERMES_HOME%
echo [duffy] %DATE% %TIME% DUET_PROJECT_ROOT=%DUET_PROJECT_ROOT%
"%LOCALAPPDATA%\hermes\hermes-agent\venv\Scripts\python.exe" -m daak_duffy worker --port 8899
