@echo off
REM Service wrapper: append everything to a log so the scheduled task leaves evidence.
setlocal
set "LOG=%LOCALAPPDATA%\hermes\plugin-data\daak-duffy\worker.log"
if not exist "%LOCALAPPDATA%\hermes\plugin-data\daak-duffy" mkdir "%LOCALAPPDATA%\hermes\plugin-data\daak-duffy"
echo ===== service start %DATE% %TIME% ===== >> "%LOG%"
call "%~dp0daak-duffy-worker.cmd" >> "%LOG%" 2>&1
echo ===== service exit %ERRORLEVEL% %DATE% %TIME% ===== >> "%LOG%"
