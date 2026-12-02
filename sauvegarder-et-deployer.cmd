@echo off
title Sauvegarde et Deploiement - Assistant Memoire
cd /d "%~dp0"

echo ====================================================
echo   Sauvegarde & Deploiement Assistant Memoire
echo ====================================================
echo.

echo 1/4 Compilation du projet (TypeScript + Vite)...
call npm run build
if %errorlevel% neq 0 (
    echo [ERREUR] La compilation a echoue.
    pause
    exit /b %errorlevel%
)

copy /y dist\index.html dist\404.html >nul

echo.
echo 2/4 Synchronisation Android (Capacitor)...
call npx cap sync android

echo.
echo 3/4 Sauvegarde Git locale (commit horodate si changements)...
git add .
git diff --cached --quiet
if %errorlevel% neq 0 (
    for /f "tokens=1-3 delims=/ " %%a in ("%date%") do set TODAY=%%c-%%b-%%a
    git commit -m "Sauvegarde automatique %TODAY% %time:~0,5%"
) else (
    echo [*] Aucune modification locale a commiter.
)

echo.
echo 4/4 Envoi vers GitHub (declenche APK + GitHub Pages)...
git push origin main

echo.
echo ====================================================
echo   Sauvegarde terminee !
echo   Web  : https://fermemalek.github.io/assistant-memoire/
echo   APK  : https://github.com/fermemalek/assistant-memoire/actions
echo ====================================================
pause
