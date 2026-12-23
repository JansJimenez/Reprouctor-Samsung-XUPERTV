# Detiene limpiamente el servidor auxiliar LAN de XuperTV Tizen.
param(
    [int]$Port = 8910
)

$ErrorActionPreference = 'SilentlyContinue'
$pidFile = Join-Path $env:TEMP 'xupertv-tizen-server.pid'

try {
    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/shutdown" -Method Get -TimeoutSec 3
    if ($resp.stopping) {
        Write-Host "Servidor detenido limpiamente vía HTTP (puerto $Port)."
        exit 0
    }
} catch { }

if (Test-Path $pidFile) {
    $serverPid = Get-Content $pidFile -Raw
    if ($serverPid -match '^\d+$') {
        Stop-Process -Id ([int]$serverPid) -Force
        Remove-Item $pidFile -Force
        Write-Host "Proceso $serverPid detenido."
        exit 0
    }
}

Write-Host "No se detectó ningún servidor auxiliar en ejecución."
