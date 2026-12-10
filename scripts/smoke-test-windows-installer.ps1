[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$InstallerPath,
  [Parameter(Mandatory = $true)]
  [ValidateSet('x86', 'x64')]
  [string]$Architecture
)

$ErrorActionPreference = 'Stop'
$installer = (Resolve-Path -LiteralPath $InstallerPath).Path
$installRoot = Join-Path $env:RUNNER_TEMP ("ryanai-installer-smoke-" + $Architecture)

if (Test-Path -LiteralPath $installRoot) {
  Remove-Item -LiteralPath $installRoot -Recurse -Force
}
New-Item -ItemType Directory -Path $installRoot | Out-Null

Write-Host "Installing $Architecture RyanAI NSIS package..."
$install = Start-Process -FilePath $installer -ArgumentList @('/S', "/D=$installRoot") -Wait -PassThru
if ($install.ExitCode -ne 0) {
  throw "NSIS installer exited with code $($install.ExitCode)."
}

$app = Get-ChildItem -LiteralPath $installRoot -Filter '*.exe' -File -Recurse |
  Where-Object { $_.Name -match '^(RyanAI|ryan-app)\.exe$' } |
  Select-Object -First 1
if (-not $app) {
  throw "Installed application executable was not found under $installRoot."
}

Write-Host "Launching installed application: $($app.FullName)"
$process = Start-Process -FilePath $app.FullName -PassThru
try {
  Start-Sleep -Seconds 12
  $process.Refresh()
  if ($process.HasExited) {
    throw "Installed RyanAI exited during startup smoke test (exit code $($process.ExitCode))."
  }
  Write-Host "Installed RyanAI remained running for the 12-second startup smoke window."
}
finally {
  if (-not $process.HasExited) {
    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
  }
}

$uninstaller = Join-Path $installRoot 'uninstall.exe'
if (-not (Test-Path -LiteralPath $uninstaller)) {
  throw 'NSIS uninstall.exe was not found; installation is incomplete.'
}
Write-Host 'Uninstalling smoke-test installation...'
$uninstall = Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait -PassThru
if ($uninstall.ExitCode -ne 0) {
  throw "NSIS uninstaller exited with code $($uninstall.ExitCode)."
}

Write-Host "PASS: $Architecture installer installed, launched, stayed alive, and uninstalled."
