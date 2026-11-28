@echo off
REM Service wrapper: runs the worker and appends everything to a log file so the
REM scheduled task (no console) still leaves evidence of what got mounted.
setlocal
set "LOG=%LOCALAPPDATA%\hermes\plugin-data\daak-duffy\worker.log"
if not exist "%LOCALAPPDATA%\hermes\plugin-data\daak-duffy" mkdir "%LOCALAPPDATA%\hermes\plugin-data\daak-duffy"
echo ===== service start %DATE% %TIME% ===== >> "%LOG%"
call "%~dp0daak-duffy-worker.cmd" >> "%LOG%" 2>&1
echo ===== service exit %ERRORLEVEL% %DATE% %TIME% ===== >> "%LOG%"
