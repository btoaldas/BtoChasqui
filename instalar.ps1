[CmdletBinding(PositionalBinding = $false)]
param(
    [switch]$Ayuda,
    [switch]$SinServicio,
    [switch]$SinVincular,
    [switch]$Si
)

$ErrorActionPreference = 'Stop'

$textoAyuda = @'
Instala BtoChasqui en Windows x64.

Uso: pwsh -NoProfile -File instalar.ps1 [opciones]

  -SinServicio   No configura el arranque automático.
  -SinVincular   No inicia la vinculación por QR.
  -Si             Acepta la descarga de Node portátil sin preguntar.
  -Ayuda          Muestra esta ayuda sin instalar nada.
'@

if ($args.Count -gt 0) {
    Write-Error "Parámetro desconocido: $($args -join ' ')"
    exit 2
}
if ($Ayuda) {
    Write-Output $textoAyuda
    exit 0
}

if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    Write-Error 'instalar.ps1 solo instala BtoChasqui en Windows.'
    exit 1
}

$versionNode = '22.23.0'
$destinoPaquete = 'win-x64'
$archivoNode = "node-v$versionNode-win-x64.zip"
$shaNode = '425a5bd68cc95e8eb16bcccd0a75081b48983fc6a26f67126bd4d6c7198231e8'

$arquitectura = [Runtime.InteropServices.RuntimeInformation]::OSArchitecture
if ($arquitectura -eq [Runtime.InteropServices.Architecture]::Arm64) {
    # Windows 11 ARM ejecuta programas x64 por emulación: se usa el paquete x64.
    Write-Host 'Windows ARM64: se usa el paquete x64 (Windows 11 lo ejecuta por emulación).'
} elseif ($arquitectura -ne [Runtime.InteropServices.Architecture]::X64) {
    Write-Error "Arquitectura no compatible: $arquitectura. Este instalador requiere Windows x64 o Windows 11 ARM64."
    exit 1
}

$paquetes = @(Get-ChildItem -LiteralPath $PSScriptRoot -Filter "btochasqui-motor-*-$destinoPaquete.tar.gz" -File -ErrorAction SilentlyContinue)
if ($paquetes.Count -gt 1) {
    Write-Error "Hay más de un paquete del motor para $destinoPaquete junto al instalador. Conserva solo la versión que quieras instalar."
    exit 1
}
$paqueteMotor = if ($paquetes.Count -eq 1) { $paquetes[0] } else { $null }
$fuente = Join-Path $PSScriptRoot 'motor'
if (-not $paqueteMotor -and -not (Test-Path -LiteralPath $fuente -PathType Container)) {
    Write-Error "No se encontró btochasqui-motor-*-$destinoPaquete.tar.gz ni la carpeta $fuente"
    exit 1
}

if ($env:BTOCHASQUI_HOME) {
    $btochasquiHome = [IO.Path]::GetFullPath($env:BTOCHASQUI_HOME)
} else {
    $btochasquiHome = Join-Path $HOME '.btochasqui'
}
$destinoMotor = Join-Path $btochasquiHome 'motor'
if (Test-Path -LiteralPath $destinoMotor) {
    Write-Error "Ya existe $destinoMotor; no se reemplazó ni modificó."
    exit 1
}

function Get-NodeMajor([string]$Ruta) {
    try {
        $resultado = & $Ruta -p "Number(process.versions.node.split('.')[0])" 2>$null
        if ($LASTEXITCODE -ne 0) { return 0 }
        return [int]$resultado
    } catch {
        return 0
    }
}

function Test-Node20([string]$Ruta) {
    return (Get-NodeMajor $Ruta) -ge 20
}

$node = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $node) { $node = Get-Command node -ErrorAction SilentlyContinue }
$nodePath = if ($node -and (Test-Node20 $node.Source)) { $node.Source } else { $null }
$nodeRuntime = if ($nodePath) { Split-Path -Parent $nodePath } else { $null }

$nodeRoot = Join-Path $btochasquiHome 'node'
$nodePortable = Join-Path $nodeRoot 'node.exe'
$nodeFolder = Join-Path $nodeRoot "node-v$versionNode-win-x64"
if (-not $nodePath -and (Test-Path -LiteralPath $nodePortable -PathType Leaf) -and
    (Test-Node20 $nodePortable)) {
    $nodePath = $nodePortable
    $nodeRuntime = if (Test-Path -LiteralPath $nodeFolder -PathType Container) {
        $nodeFolder
    } else {
        $nodeRoot
    }
}

if (-not $nodePath) {
    if (-not $Si) {
        $respuesta = Read-Host "No hay Node.js 20 o posterior. ¿Descargar Node.js $versionNode portátil desde nodejs.org? [s/N]"
        if ($respuesta -notmatch '^(?i:s|si|sí)$') {
            Write-Error 'Instalación cancelada. Instala Node.js 20 o posterior o repite con -Si.'
            exit 1
        }
    }

    New-Item -ItemType Directory -Path $nodeRoot -Force | Out-Null
    $nodeArchive = Join-Path $nodeRoot $archivoNode
    if (-not (Test-Path -LiteralPath $nodeArchive -PathType Leaf)) {
        $parcial = "$nodeArchive.parcial.$PID"
        $url = "https://nodejs.org/dist/v$versionNode/$archivoNode"
        Write-Host "Descargando $url"
        Invoke-WebRequest -Uri $url -OutFile $parcial
        $real = (Get-FileHash -LiteralPath $parcial -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($real -ne $shaNode) {
            Write-Error "El SHA-256 de Node no coincide; se conservó $parcial para revisión. Esperado: $shaNode. Obtenido: $real."
            exit 1
        }
        Move-Item -LiteralPath $parcial -Destination $nodeArchive
    }

    $real = (Get-FileHash -LiteralPath $nodeArchive -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($real -ne $shaNode) {
        Write-Error "El SHA-256 de $nodeArchive no coincide; no se usó. Esperado: $shaNode. Obtenido: $real."
        exit 1
    }

    if (Test-Path -LiteralPath $nodeFolder) {
        $extraido = Join-Path $nodeFolder 'node.exe'
        if (-not (Test-Path -LiteralPath $extraido -PathType Leaf)) {
            Write-Error "Ya existe una extracción incompleta en $nodeFolder; no se reemplazó."
            exit 1
        }
    } else {
        Expand-Archive -LiteralPath $nodeArchive -DestinationPath $nodeRoot
        $extraido = Join-Path $nodeFolder 'node.exe'
    }

    if (-not (Test-Path -LiteralPath $extraido -PathType Leaf)) {
        Write-Error "El paquete oficial no contiene $extraido"
        exit 1
    }
    if (Test-Path -LiteralPath $nodePortable) {
        if (-not (Test-Node20 $nodePortable)) {
            Write-Error "Ya existe $nodePortable, pero no es Node 20 o posterior; no se reemplazó."
            exit 1
        }
    } else {
        Copy-Item -LiteralPath $extraido -Destination $nodePortable
    }
    if ((& $nodePortable --version) -ne "v$versionNode") {
        Write-Error "El Node extraído no informa la versión v$versionNode."
        exit 1
    }
    $nodePath = $nodePortable
    $nodeRuntime = $nodeFolder
}

$env:BTOCHASQUI_HOME = $btochasquiHome
New-Item -ItemType Directory -Path $btochasquiHome -Force | Out-Null

if ($paqueteMotor) {
    $tar = Get-Command tar.exe -ErrorAction SilentlyContinue
    if (-not $tar) { $tar = Get-Command tar -ErrorAction SilentlyContinue }
    if (-not $tar) {
        Write-Error 'Windows no tiene disponible tar.exe para extraer el paquete del motor.'
        exit 1
    }
    $miembros = @(& $tar.Source -tzf $paqueteMotor.FullName)
    if ($LASTEXITCODE -ne 0) {
        Write-Error "No se pudo leer $($paqueteMotor.FullName)"
        exit 1
    }
    foreach ($miembro in $miembros) {
        if ($miembro -notmatch '^motor(?:/|$)' -or $miembro -match '(^|/)\.\.(/|$)') {
            Write-Error 'El paquete del motor no tiene la estructura segura esperada motor/.'
            exit 1
        }
    }
    & $tar.Source -xzf $paqueteMotor.FullName -C $btochasquiHome
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} else {
    New-Item -ItemType Directory -Path $destinoMotor | Out-Null
    Get-ChildItem -LiteralPath $fuente -Force |
        Where-Object { $_.Name -ne 'node_modules' } |
        Copy-Item -Destination $destinoMotor -Recurse -Force

    $npmCli = Join-Path $nodeRuntime 'node_modules\npm\bin\npm-cli.js'
    if (Test-Path -LiteralPath $npmCli -PathType Leaf) {
        Push-Location $destinoMotor
        try {
            & $nodePath $npmCli ci --omit=dev --ignore-scripts --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { throw "npm ci terminó con código $LASTEXITCODE" }
        } finally {
            Pop-Location
        }
    } else {
        $npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
        if (-not $npm) { $npm = Get-Command npm -ErrorAction SilentlyContinue }
        if (-not $npm) {
            Write-Error "No se encontró npm para preparar el motor desde $fuente"
            exit 1
        }
        Push-Location $destinoMotor
        try {
            & $npm.Source ci --omit=dev --ignore-scripts --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { throw "npm ci terminó con código $LASTEXITCODE" }
        } finally {
            Pop-Location
        }
    }
}

$btochasquiBin = Join-Path $destinoMotor 'bin\btochasqui.mjs'
if (-not (Test-Path -LiteralPath $btochasquiBin -PathType Leaf)) {
    Write-Error "La instalación no contiene $btochasquiBin"
    exit 1
}

if (-not $SinServicio) {
    & $nodePath $btochasquiBin instalar-servicio
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
if (-not $SinVincular) {
    & $nodePath $btochasquiBin vincular
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

Write-Host ''
Write-Host "BtoChasqui quedó instalado en $destinoMotor"
Write-Host 'Integración genérica:'
& $nodePath $btochasquiBin integrar generico
exit $LASTEXITCODE
