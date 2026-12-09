@echo off
title Push to GitHub

set GIT=C:\Users\LCJ1WHU\AppData\Local\Programs\Git\cmd\git.exe
set PROXY=http://127.0.0.1:12450
cd /d "d:\LCJ1WHU\Desktop\资料\workspace\Embodied Intelligence"

rem ===== commit message: use first argument, or default with timestamp =====
set MSG=%~1
if "%MSG%"=="" set MSG=Update %date% %time%

echo [1/3] Staging changes...
"%GIT%" add -A

echo [2/3] Committing: %MSG%
"%GIT%" -c user.name="Liuchangjin123" -c user.email="Liuchangjin123@users.noreply.github.com" commit -m "%MSG%"
if %errorlevel% neq 0 (
    echo [INFO] Nothing to commit, trying push anyway...
)

echo [3/3] Pushing to GitHub...
"%GIT%" -c http.proxy=%PROXY% push
if %errorlevel% equ 0 (
    echo.
    echo [OK] Push succeeded!
) else (
    echo.
    echo [FAIL] Push failed. Check network/proxy, then try again.
)
pause
