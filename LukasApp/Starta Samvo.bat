@echo off
title Samvo
cd /d "%~dp0"
echo Startar Samvo...
echo Stang det har fonstret for att stanga av Samvo.
echo.
start "" http://localhost:3000
node --no-warnings=ExperimentalWarning server.js
pause
