@echo off
REM DAAK Duffy worker launcher. Project root derives from this file's location:
REM   <root>\.agent-bridge\tools\daak-duffy-worker.cmd  ->  <root>
REM No non-ASCII literal and no parentheses in REM lines: cmd.exe misparses both.
setlocal
set "HERMES_HOME=%LOCALAPPDATA%\hermes"
for %%I in ("%~dp0..\..") do set "DUET_PROJECT_ROOT=%%~fI"
set "PYTHONIOENCODING=utf-8"
REM Multi-role /swarm tasks exceed 900s; a timeout aborts instead of falling back.
set "DUET_TASK_TIMEOUT=1800"

REM agy needs the local proxy, else it hangs silently.
set "HTTP_PROXY=http://127.0.0.1:7897"
set "HTTPS_PROXY=http://127.0.0.1:7897"
set "ALL_PROXY=http://127.0.0.1:7897"
set "NO_PROXY=127.0.0.1,localhost,::1"
set "http_proxy=%HTTP_PROXY%"
set "https_proxy=%HTTPS_PROXY%"
set "no_proxy=%NO_PROXY%"

set "PLUGIN=%LOCALAPPDATA%\hermes\plugins\daak-duffy"

cd /d "%PLUGIN%" || exit /b 1
echo [duffy] %DATE% %TIME% root=%DUET_PROJECT_ROOT% timeout=%DUET_TASK_TIMEOUT% home=%HERMES_HOME%
"%LOCALAPPDATA%\hermes\hermes-agent\venv\Scripts\python.exe" -m daak_duffy worker --port 8899
