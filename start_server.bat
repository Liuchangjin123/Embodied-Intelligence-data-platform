@echo off
title Data Platform Server

rem ===== config =====
set PYTHON=D:\anaconda3\envs\data-platform\python.exe
set PORT=8000
cd /d "%~dp0"

rem ===== check port =====
netstat -ano | findstr ":%PORT% " | findstr "LISTENING" >nul
if %errorlevel%==0 (
    echo [WARN] Port %PORT% is already in use. Server may be running.
    echo        Open: http://127.0.0.1:%PORT%
    choice /c YN /m "Start another instance anyway"
    if errorlevel 2 exit /b
)

rem ===== start =====
echo [START] Data platform server: http://0.0.0.0:%PORT%
echo [TIP]   Close this window to stop the server.
echo.

rem apply migrations (idempotent)
%PYTHON% manage.py migrate --noinput

start "" http://127.0.0.1:%PORT%
%PYTHON% manage.py runserver 0.0.0.0:%PORT%
