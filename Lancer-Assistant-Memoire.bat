@echo off
title Assistant Memoire
cd /d "%~dp0"

echo ==============================================
echo       Lancement de Assistant Memoire
echo ==============================================

netstat -ano | findstr :5173 | findstr LISTENING >nul
if %errorlevel% neq 0 (
    echo [*] Demarrage du serveur local (auto-restart)...
    start "" /b cmd /c "npm run dev:auto"
    timeout /t 3 /nobreak >nul
) else (
    echo [*] Le serveur est deja actif.
)

echo [*] Ouverture de l'application dans votre navigateur...
start http://127.0.0.1:5173/
exit
