<#
.SYNOPSIS
  Installs (or updates, or removes) the Route Windows client for the current user, from dist-windows\Route.

.DESCRIPTION
  Copies the bundle built by publish.ps1 to %LOCALAPPDATA%\Programs\Route and adds a Start menu
  shortcut. An existing route.json is kept.
  -DeviceKey (or TRANSIT_DEVICE_KEY from personal-arr\.env) is written into a new route.json so the app skips the PIN gate. No admin rights needed.

.EXAMPLE
  pwsh windows/publish.ps1; pwsh windows/install.ps1
  pwsh windows/install.ps1 -DesktopShortcut
  pwsh windows/install.ps1 -Uninstall
#>
param(
  [switch]$DesktopShortcut,
  [switch]$Uninstall,
  [string]$DeviceKey
)
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$src = Join-Path $root 'dist-windows\Route'
$dest = Join-Path $env:LOCALAPPDATA 'Programs\Route'
$startLnk = Join-Path ([Environment]::GetFolderPath('Programs')) 'Route.lnk'
$deskLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Route.lnk'

function Stop-Route {
  # Only processes that run from the install folder (not a dev build elsewhere).
  Get-Process Route -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and $_.Path.StartsWith($dest, [StringComparison]::OrdinalIgnoreCase) } |
    ForEach-Object { $_.CloseMainWindow() | Out-Null; if (-not $_.WaitForExit(3000)) { $_.Kill($true) } }
}

if ($Uninstall) {
  Stop-Route
  Remove-Item $startLnk, $deskLnk -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force $dest -ErrorAction SilentlyContinue
  Write-Host "Removed $dest and the shortcuts. Window position and the WebView2 cache in $env:LOCALAPPDATA\Route were kept; delete that folder to remove them too."
  return
}

if (-not (Test-Path (Join-Path $src 'Route.exe'))) { throw "No bundle in $src. Run windows/publish.ps1 first." }

Stop-Route
New-Item -ItemType Directory -Force $dest | Out-Null
$keep = Join-Path $dest 'route.json'
$saved = if (Test-Path $keep) { Get-Content -Raw $keep } else { $null }
Copy-Item -Recurse -Force (Join-Path $src '*') $dest
if ($saved) { Set-Content -NoNewline -Path $keep -Value $saved }

# Device key (shared transit PIN gate): -DeviceKey, else TRANSIT_DEVICE_KEY from personal-arr\.env. Never printed.
if (-not $DeviceKey) {
  $env1 = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'GitHub\personal-arr\.env'
  if (Test-Path $env1) {
    $m = Select-String -Path $env1 -Pattern '^\s*TRANSIT_DEVICE_KEY\s*=\s*(.+?)\s*$' | Select-Object -First 1
    if ($m) { $DeviceKey = $m.Matches[0].Groups[1].Value.Trim('"', "'") }
  }
}
if ($DeviceKey) {
  # Keep a deviceKey already in route.json; otherwise add it (the json is JSONC: edit the text, not parse it).
  $cur = Get-Content -Raw $keep
  if ($cur -notmatch '(?m)^\s*"deviceKey"') {
    $line = '  "deviceKey": ' + (ConvertTo-Json $DeviceKey)
    $cur = $cur -replace '(?m)^(\s*"server"\s*:\s*"[^"]*")\s*,?\s*$', ('$1,' + [Environment]::NewLine + $line)
    Set-Content -NoNewline -Path $keep -Value $cur
    Write-Host 'Device key written to route.json.'
  }
}

$shell = New-Object -ComObject WScript.Shell
foreach ($lnk in @($startLnk) + $(if ($DesktopShortcut) { @($deskLnk) } else { @() })) {
  $s = $shell.CreateShortcut($lnk)
  $s.TargetPath = Join-Path $dest 'Route.exe'
  $s.WorkingDirectory = $dest
  $s.Description = 'Route - files and media player'
  $s.Save()
}
Write-Host "Installed to $dest (Start menu: Route). It shows the server in $keep." -ForegroundColor Green
