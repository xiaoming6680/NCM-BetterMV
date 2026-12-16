# Builds the plugin and packs it as dist/ncm-better-mv.plugin (a zip BetterNCM installs: manifest.json, bettermv.js,
# the store's preview.webp, LICENSE, fonts/ with their licence, previews/ — the settings page's scene sketches, obs/ —
# the OBS output's page and local server, export/ — the video encoder of 下载 MV). Entry names use forward slashes,
# which Compress-Archive on Windows PowerShell 5.1 does not.
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $projectRoot
$previousDevBuild = $env:BMV_DEV_BUILD
try {
    $env:BMV_DEV_BUILD = '0'
    bunx vite build --config vite.plugin.config.ts
    if ($LASTEXITCODE -ne 0) { throw '打包失败' }
} finally { $env:BMV_DEV_BUILD = $previousDevBuild; Pop-Location }
& (Join-Path $PSScriptRoot 'build-obs.ps1')
& (Join-Path $PSScriptRoot 'build-encode.ps1')
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$out = Join-Path $projectRoot 'dist\ncm-better-mv.plugin'
if (Test-Path -LiteralPath $out) { Remove-Item -LiteralPath $out -Force }
$zip = [System.IO.Compression.ZipFile]::Open($out, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    $entries = @(
        @{ From = (Join-Path $projectRoot 'dist\plugin\manifest.json'); Name = 'manifest.json' },
        @{ From = (Join-Path $projectRoot 'dist\plugin\bettermv.js'); Name = 'bettermv.js' },
        @{ From = (Join-Path $projectRoot 'plugin\preview.webp'); Name = 'preview.webp' },
        @{ From = (Join-Path $projectRoot 'LICENSE'); Name = 'LICENSE' },
        @{ From = (Join-Path $projectRoot 'public\fonts\OFL.txt'); Name = 'fonts/OFL.txt' },
        @{ From = (Join-Path $projectRoot 'plugin\obs\index.html'); Name = 'obs/index.html' },
        @{ From = (Join-Path $projectRoot 'dist\obs\obs.js'); Name = 'obs/obs.js' },
        @{ From = (Join-Path $projectRoot 'dist\obs\bettermv-obs.exe'); Name = 'obs/bettermv-obs.exe' },
        @{ From = (Join-Path $projectRoot 'dist\export\bettermv-encode.exe'); Name = 'export/bettermv-encode.exe' }
    )
    foreach ($font in @(Get-ChildItem -LiteralPath (Join-Path $projectRoot 'public\fonts') -Filter '*.ttf') + @(Get-ChildItem -LiteralPath (Join-Path $projectRoot 'public\fonts') -Filter '*.woff2')) {
        $entries += @{ From = $font.FullName; Name = 'fonts/' + $font.Name }
    }
    foreach ($sketch in Get-ChildItem -LiteralPath (Join-Path $projectRoot 'public\previews') -Filter '*.webp') {
        $entries += @{ From = $sketch.FullName; Name = 'previews/' + $sketch.Name }
    }
    foreach ($e in $entries) {
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $e.From, $e.Name, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
} finally { $zip.Dispose() }
Write-Output "已生成 $out（$([math]::Round((Get-Item -LiteralPath $out).Length / 1MB, 2)) MB）。"
