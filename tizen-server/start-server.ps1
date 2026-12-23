# Inicia el servidor auxiliar LAN de XuperTV para Samsung Tizen en Windows.
# Detecta Node.js automáticamente (PATH, Program Files o Tizen Studio) y verifica
# que el puerto LAN (por defecto 8910) esté disponible.
param(
    [int]$Port = 0,
    [switch]$OpenFirewall
)

$ErrorActionPreference = 'Stop'
$scriptDir = $PSScriptRoot
$serverJs = Join-Path $scriptDir 'server.js'
$configPath = Join-Path $scriptDir 'config.json'

function Find-NodeExe {
    $cmd = Get-Command node -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source) { return $cmd.Source }

    $candidates = @(
        'C:\Program Files\nodejs\node.exe',
        'C:\Program Files (x86)\nodejs\node.exe',
        'C:\tizen-studio\tools\speedscope\node.exe'
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) { return $c }
    }
    return $null
}

$nodeExe = Find-NodeExe
if (-not $nodeExe) {
    Write-Error "No se encontró Node.js. Instala Node.js LTS (https://nodejs.org/) o asegúrate de tener Tizen Studio en C:\tizen-studio."
    exit 1
}

$cfgPort = 8910
if (Test-Path $configPath) {
    try {
        $cfg = Get-Content $configPath -Raw | ConvertFrom-Json
        if ($cfg.port) { $cfgPort = [int]$cfg.port }
    } catch { }
}
if ($Port -gt 0) {
    $cfgPort = $Port
    $env:TIZEN_SERVER_PORT = "$Port"
}

if ($OpenFirewall) {
    Write-Host "Creando regla de Firewall de Windows para el puerto TCP $cfgPort (perfil Privado/LAN)..."
    try {
        netsh advfirewall firewall delete rule name="XuperTV Tizen LAN Server" | Out-Null 2>&1
        netsh advfirewall firewall add rule name="XuperTV Tizen LAN Server" dir=in action=allow protocol=TCP localport=$cfgPort profile=private | Out-Null
        Write-Host "Regla de firewall aplicada."
    } catch {
        Write-Warning "No se pudo crear la regla de firewall (ejecuta PowerShell como Administrador si el TV no logra conectar)."
    }
}

Write-Host "Usando Node.js: $nodeExe"
& $nodeExe $serverJs
