# Conecta con el televisor Samsung Tizen (Modo Desarrollador), verifica su
# versión real de Tizen, instala XUPER-HYDRA-SAMSUNG.wgt y lanza la app.
param(
    [Parameter(Mandatory = $false)]
    [string]$TvIp = '',
    [string]$WgtPath = '',
    [string]$TizenStudioDir = 'C:\tizen-studio'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$sdb = Join-Path $TizenStudioDir 'tools\sdb.exe'
$tizenCli = Join-Path $TizenStudioDir 'tools\ide\bin\tizen.bat'

if (-not (Test-Path $sdb)) { throw "No se encontró sdb.exe en $sdb" }
if (-not (Test-Path $tizenCli)) { throw "No se encontró tizen.bat en $tizenCli" }

if (-not $WgtPath) {
    $WgtPath = Join-Path $root 'dist-tizen\XUPER-HYDRA-SAMSUNG.wgt'
}
if (-not (Test-Path $WgtPath)) {
    Write-Host "No existe $WgtPath; compilando primero..."
    & (Join-Path $PSScriptRoot 'build-wgt.ps1') -TizenStudioDir $TizenStudioDir
}

if (-not $TvIp) {
    $TvIp = Read-Host "Ingresa la IP del televisor Samsung UN50MU6103 (ej. 192.168.1.50)"
}
if (-not $TvIp) { throw "Debes indicar la IP del televisor." }

$target = "${TvIp}:26101"
Write-Host "Conectando por SDB a $target ..."
& $sdb connect $target
Start-Sleep -Seconds 1

Write-Host "Dispositivos conectados:"
& $sdb devices

Write-Host ""
Write-Host "Verificando modelo y versión real de Tizen en el televisor..."
$cap = & $sdb -s $target capability 2>&1
$cap | Select-String "platform_version|model_name|cpu_arch|sdk_toolpath" | ForEach-Object { Write-Host "  $_" }

Write-Host ""
Write-Host "Instalando $(Split-Path -Leaf $WgtPath) en $target ..."
$wgtDir = Split-Path -Parent $WgtPath
$wgtName = Split-Path -Leaf $WgtPath
& $tizenCli install -n $wgtName -t $target -- $wgtDir
if ($LASTEXITCODE -ne 0) {
    throw "Error instalando el WGT. Verifica que el certificado SamsungTV incluya el DUID de tu TV."
}

Write-Host ""
Write-Host "Lanzando XuperTV Samsung (XupHydra01.XuperTV)..."
& $tizenCli run -p XupHydra01.XuperTV -t $target
Write-Host "Listo. Asegúrate de tener abierto INICIAR-SERVIDOR-TIZEN.bat en tu PC."
