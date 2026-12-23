@echo off
title XuperTV Samsung Tizen - Compilar e Instalar WGT
echo ==============================================================
echo   XuperTV Samsung Tizen (UN50MU6103)
echo   1) Compilar y firmar XUPER-HYDRA-SAMSUNG.wgt
echo   2) Compilar e instalar en el televisor Samsung
echo ==============================================================
set /p OPT="Elige una opcion (1 o 2): "
if "%OPT%"=="2" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\tizen\build-wgt.ps1"
  if %errorlevel% neq 0 pause & exit /b %errorlevel%
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\tizen\install-tv.ps1"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\tizen\build-wgt.ps1"
)
echo.
pause
