@echo off
title Assistant Memoire - Serveur Local (Auto-Restart)
cd /d "%~dp0"
node scripts/dev-watchdog.mjs
pause
