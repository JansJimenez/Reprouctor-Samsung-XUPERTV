@echo off
title XuperTV - Servidor Auxiliar LAN (Samsung Tizen)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tizen-server\start-server.ps1"
echo.
pause
