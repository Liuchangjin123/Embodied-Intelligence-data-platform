@echo off
title Stop Data Platform Server

set PORT=8000

rem ===== kill processes listening on port (with child tree) =====
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":%PORT% " ^| findstr "LISTENING"') do (
    echo [STOP] Terminating PID %%a on port %PORT% ...
    taskkill /f /t /pid %%a
)

rem ===== kill any leftover runserver processes =====
for /f "tokens=2" %%p in ('wmic process where "name='python.exe'" get ProcessId^,CommandLine 2^>nul ^| findstr /i "runserver"') do (
    echo [STOP] Terminating leftover runserver PID %%p ...
    taskkill /f /t /pid %%p
)

rem ===== verify =====
ping -n 2 127.0.0.1 >nul
netstat -ano | findstr ":%PORT% " | findstr "LISTENING" >nul
if %errorlevel%==0 (
    echo [WARN] Port %PORT% is still in use, please check manually.
) else (
    echo [OK] Service on port %PORT% has been stopped.
    echo [TIP] If other pages still open, it is browser cache - press Ctrl+Shift+R to refresh.
)
pause
