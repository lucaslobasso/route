<#
.SYNOPSIS
  Builds the Windows client: dist-windows\Route\ and dist-windows\Route-<version>-win-x64.zip.

.DESCRIPTION
  The Windows app is a WebView2 client only: it shows the web client served by a Route server
  (Docker, see README). Nothing here starts a server. Layout of the bundle:
    Route.exe     the app (needs the .NET 11 Desktop Runtime and WebView2, both standard on Windows 11)
    route.json    settings: { "server": "http://localhost:7338" } (created with defaults if missing)

.EXAMPLE
  pwsh windows/publish.ps1
#>
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$out = Join-Path $root 'dist-windows\Route'
$version = '0.1.0'

function Step($what) { Write-Host "`n== $what" -ForegroundColor Cyan }
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed (exit $LASTEXITCODE)" } }

Remove-Item -Recurse -Force $out -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $out | Out-Null

Step 'Windows app'
dotnet publish (Join-Path $root 'windows\Route.Windows') -c Release -o $out --nologo
Check 'app publish'
Get-ChildItem $out -File | Where-Object { $_.Extension -in '.pdb', '.xml' } | Remove-Item

$json = Join-Path $out 'route.json'
if (-not (Test-Path $json)) {
  @'
{
  // The Route server to show. Docker on this PC: http://localhost:7338. Elsewhere: http://192.168.1.20:7338
  "server": "http://localhost:7338"
  // Optional: the server's TRANSIT_DEVICE_KEY, so this app skips the PIN (install.ps1 fills it in).
  // "deviceKey": ""
}
'@ | Set-Content -Encoding utf8 $json
}

Step 'Zip'
$zip = Join-Path $root "dist-windows\Route-$version-win-x64.zip"
Remove-Item $zip -ErrorAction SilentlyContinue
Compress-Archive -Path (Join-Path $out '*') -DestinationPath $zip
$size = (Get-ChildItem -Recurse $out | Measure-Object Length -Sum).Sum / 1MB
Write-Host ("`nBundle: {0} ({1:N1} MB)`nZip:    {2}" -f $out, $size, $zip) -ForegroundColor Green
