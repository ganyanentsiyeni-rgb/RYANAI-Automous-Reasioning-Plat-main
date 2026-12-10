[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$InstallerPath,
  [Parameter(Mandatory = $true)]
  [ValidateSet('nsis', 'msi')]
  [string]$InstallerType,
  [Parameter(Mandatory = $true)]
  [ValidateSet('x86', 'x64')]
  [string]$Architecture
)

$ErrorActionPreference = 'Stop'
$installer = (Resolve-Path -LiteralPath $InstallerPath).Path
$installRoot = Join-Path $env:RUNNER_TEMP ("ryanai-installer-smoke-" + $Architecture + "-" + $InstallerType)

if (Test-Path -LiteralPath $installRoot) {
  Remove-Item -LiteralPath $installRoot -Recurse -Force
}
New-Item -ItemType Directory -Path $installRoot | Out-Null

if ($InstallerType -eq 'nsis') {
  Write-Host "Installing $Architecture RyanAI NSIS package..."
  $install = Start-Process -FilePath $installer -ArgumentList @('/S', "/D=$installRoot") -Wait -PassThru
} else {
  Write-Host "Installing $Architecture RyanAI MSI package..."
  $msiLog = Join-Path $env:RUNNER_TEMP ("ryanai-msi-install-" + $Architecture + ".log")
  $install = Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/i', $installer, '/qn', '/norestart', "INSTALLDIR=$installRoot", '/l*v', $msiLog) -Wait -PassThru
}
if ($install.ExitCode -notin @(0, 3010)) {
  throw "$InstallerType installer exited with code $($install.ExitCode)."
}

$registeredLocations = @()
$searchRoots = @($installRoot)
if ($InstallerType -eq 'msi') {
  $uninstallKeys = @(
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  )
  foreach ($key in $uninstallKeys) {
    $registeredLocations += Get-ItemProperty -Path $key -ErrorAction SilentlyContinue |
      Where-Object { $_.DisplayName -match '^RyanAI(\s|$)' } |
      ForEach-Object { $_.InstallLocation } |
      Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
  }
  $searchRoots += $registeredLocations
  $searchRoots += (Join-Path $env:ProgramFiles 'RyanAI')
  $programFilesX86 = [Environment]::GetFolderPath('ProgramFilesX86')
  if ($programFilesX86) {
    $searchRoots += (Join-Path $programFilesX86 'RyanAI')
  }
}

$app = $null
foreach ($root in ($searchRoots | Select-Object -Unique)) {
  if (-not (Test-Path -LiteralPath $root)) { continue }
  $app = Get-ChildItem -LiteralPath $root -Filter '*.exe' -File -Recurse -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^(RyanAI|ryan-app)\.exe$' } |
    Select-Object -First 1
  if ($app) { break }
}

try {
  if (-not $app) {
    $locations = ($searchRoots | Select-Object -Unique) -join '; '
    throw "Installed application executable was not found. Checked: $locations"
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
}
finally {
  # Always remove the test installation, including when executable discovery
  # or startup verification fails. MSI uninstalls by package identity; NSIS
  # uses its installation-local uninstaller.
  Write-Host 'Uninstalling smoke-test installation...'
  if ($InstallerType -eq 'nsis') {
    $uninstaller = Join-Path $installRoot 'uninstall.exe'
    if (-not (Test-Path -LiteralPath $uninstaller)) {
      throw 'NSIS uninstall.exe was not found; installation is incomplete.'
    }
    $uninstall = Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait -PassThru
  } else {
    $uninstall = Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/x', $installer, '/qn', '/norestart') -Wait -PassThru
  }
  if ($uninstall.ExitCode -notin @(0, 3010)) {
    throw "$InstallerType uninstaller exited with code $($uninstall.ExitCode)."
  }
}

Write-Host "PASS: $Architecture $InstallerType package installed, launched, stayed alive, and uninstalled."
