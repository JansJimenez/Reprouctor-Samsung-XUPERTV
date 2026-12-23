# Compila y firma el paquete XUPER-HYDRA-SAMSUNG.wgt usando Tizen Studio CLI.
param(
    [string]$Profile = 'SamsungTV',
    [string]$OutDir = 'dist-tizen',
    [string]$TizenStudioDir = 'C:\tizen-studio'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$tizenDir = Join-Path $root 'tizen'
$outFull = Join-Path $root $OutDir
$tizenCli = Join-Path $TizenStudioDir 'tools\ide\bin\tizen.bat'

if (-not (Test-Path $tizenCli)) {
    throw "No se encontró Tizen CLI en $tizenCli. Instala Tizen Studio o indica -TizenStudioDir."
}
if (-not (Test-Path (Join-Path $tizenDir 'config.xml'))) {
    throw "No se encontró tizen\config.xml."
}

New-Item -ItemType Directory -Force -Path $outFull | Out-Null
Get-ChildItem -Path $outFull -Filter '*.wgt' -ErrorAction SilentlyContinue | Remove-Item -Force

Write-Host "Compilando y firmando con el perfil de certificado '$Profile'..."
& $tizenCli package -t wgt -s $Profile -o $outFull -- $tizenDir
if ($LASTEXITCODE -ne 0) {
    throw "tizen package falló con código $LASTEXITCODE. Verifica tu perfil con: tizen security-profiles list"
}

$generated = Get-ChildItem -Path $outFull -Filter '*.wgt' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $generated) {
    throw "No se encontró ningún archivo .wgt en $outFull"
}

$targetWgt = Join-Path $outFull 'XUPER-HYDRA-SAMSUNG.wgt'
if ($generated.FullName -ne $targetWgt) {
    Move-Item -Path $generated.FullName -Destination $targetWgt -Force
}

# Verificar contenido y firmas dentro del WGT (ZIP)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead($targetWgt)
try {
    $entries = $zip.Entries | ForEach-Object { $_.FullName }
    $hasConfig = $entries -contains 'config.xml'
    $hasIndex = $entries -contains 'index.html'
    $hasAuthorSig = $entries -contains 'author-signature.xml'
    $hasDistSig = $entries -contains 'signature1.xml'
    if (-not ($hasConfig -and $hasIndex)) {
        throw "El WGT no contiene config.xml o index.html."
    }
    if (-not ($hasAuthorSig -and $hasDistSig)) {
        throw "El WGT no contiene firmas válidas (author-signature.xml / signature1.xml)."
    }
    Write-Host "Verificación de firmas WGT: author-signature.xml OK, signature1.xml OK ($($entries.Count) archivos)"
} finally {
    $zip.Dispose()
}

$file = Get-Item $targetWgt
$hash = (Get-FileHash $targetWgt -Algorithm SHA256).Hash
Write-Host ""
Write-Host "=============================================================="
Write-Host "  WGT generado y firmado correctamente"
Write-Host "  Archivo : $($file.FullName)"
Write-Host "  Tamaño  : $([math]::Round($file.Length / 1MB, 2)) MB ($($file.Length) bytes)"
Write-Host "  SHA-256 : $hash"
Write-Host "=============================================================="
