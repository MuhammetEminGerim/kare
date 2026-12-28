#requires -Version 3.0
# Builds Kare.exe (x64, .NET Framework, WinForms + WebView2).
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$src = Join-Path $root 'src'
$lib = Join-Path $src 'lib'
$manifest = Join-Path $src 'app.manifest'
$icon = Join-Path $src 'icon.ico'
$source = Join-Path $src 'Kare.cs'
$exe = Join-Path $root 'Kare.exe'

$sdkVersion = '1.0.4314.35'
$required = @(
    'Microsoft.Web.WebView2.Core.dll',
    'Microsoft.Web.WebView2.WinForms.dll',
    'WebView2Loader.dll'
)

function Get-WebView2Sdk {
    $missing = @($required | Where-Object { -not (Test-Path (Join-Path $lib $_)) })
    if ($missing.Count -eq 0) {
        return
    }

    Write-Host 'Downloading WebView2 SDK...'
    $tmp = Join-Path $env:TEMP 'kare-webview2-build'
    if (Test-Path $tmp) {
        Remove-Item $tmp -Recurse -Force
    }
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    New-Item -ItemType Directory -Force -Path $lib | Out-Null

    $nupkg = Join-Path $tmp 'webview2.nupkg'
    $url = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$sdkVersion/microsoft.web.webview2.$sdkVersion.nupkg"
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $nupkg -TimeoutSec 180

    $expanded = Join-Path $tmp 'sdk'
    Expand-Archive -Path $nupkg -DestinationPath $expanded -Force

    Copy-Item (Join-Path $expanded "lib\net462\Microsoft.Web.WebView2.Core.dll") $lib -Force
    Copy-Item (Join-Path $expanded "lib\net462\Microsoft.Web.WebView2.WinForms.dll") $lib -Force
    Copy-Item (Join-Path $expanded "runtimes\win-x64\native\WebView2Loader.dll") $lib -Force

    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host ("WebView2 SDK {0} ready." -f $sdkVersion)
}

if (-not (Test-Path $source)) {
    throw "Missing source file: $source"
}
if (-not (Test-Path $manifest)) {
    throw "Missing manifest: $manifest"
}

Get-WebView2Sdk

$iconStale = (-not (Test-Path $icon)) -or
    ((Get-Item (Join-Path $src 'make-icon.ps1')).LastWriteTime -gt (Get-Item $icon).LastWriteTime)
if ($iconStale) {
    Write-Host 'Generating icon...'
    & (Join-Path $src 'make-icon.ps1') -OutFile $icon
}

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) {
    $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path $csc)) {
    throw 'C# compiler (csc.exe) not found. .NET Framework 4.x is required.'
}

# Runtime dependencies live next to Kare.exe.
foreach ($dll in $required) {
    Copy-Item (Join-Path $lib $dll) $root -Force
}

$compileArgs = @(
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    '/optimize+',
    '/langversion:5',
    "/out:$exe",
    "/win32icon:$icon",
    "/win32manifest:$manifest",
    '/reference:System.dll',
    '/reference:System.Core.dll',
    '/reference:System.Drawing.dll',
    '/reference:System.IO.Compression.dll',
    '/reference:System.IO.Compression.FileSystem.dll',
    '/reference:System.Security.dll',
    '/reference:System.Windows.Forms.dll',
    ('/reference:' + (Join-Path $lib 'Microsoft.Web.WebView2.Core.dll')),
    ('/reference:' + (Join-Path $lib 'Microsoft.Web.WebView2.WinForms.dll')),
    $source
)

Write-Host 'Compiling Kare.exe...'
& $csc $compileArgs
if ($LASTEXITCODE -ne 0) {
    throw ("Build failed (csc exit code {0})." -f $LASTEXITCODE)
}

Write-Host ''
Write-Host ("Built: {0}" -f $exe)
Write-Host ("Size : {0:N1} KB" -f ((Get-Item $exe).Length / 1KB))
