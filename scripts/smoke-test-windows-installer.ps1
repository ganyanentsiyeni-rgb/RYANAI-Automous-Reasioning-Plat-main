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
$msiLog = Join-Path $env:RUNNER_TEMP ("ryanai-msi-install-" + $Architecture + ".log")
$productCode = $null

if (Test-Path -LiteralPath $installRoot) {
  Remove-Item -LiteralPath $installRoot -Recurse -Force
}
New-Item -ItemType Directory -Path $installRoot | Out-Null

try {
  if ($InstallerType -eq 'nsis') {
    Write-Host "Installing $Architecture RyanAI NSIS package..."
    $install = Start-Process -FilePath $installer -ArgumentList @('/S', "/D=$installRoot") -Wait -PassThru
  } else {
    Write-Host "Installing $Architecture RyanAI MSI package..."
    # Tauri/WiX controls the install directory. Do not assume INSTALLDIR is the
    # active directory property; discover the installed location from MSI metadata.
    $install = Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/i', "`"$installer`"", '/qn', '/norestart', '/L*v', "`"$msiLog`"") -Wait -PassThru
  }
  if ($install.ExitCode -notin @(0, 3010)) {
    throw "$InstallerType installer exited with code $($install.ExitCode). See $msiLog for MSI diagnostics."
  }

  if ($InstallerType -eq 'nsis') {
    $searchRoot = $installRoot
  } else {
    $uninstallRoots = @(
      'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
      'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )
    $installedEntry = Get-ItemProperty -Path $uninstallRoots -ErrorAction SilentlyContinue |
      Where-Object { $_.DisplayName -match '^RyanAI(?:\s|$)' } |
      Select-Object -First 1
    if (-not $installedEntry) {
      throw "MSI returned success but no RyanAI uninstall registration was found. See $msiLog."
    }
    $productCode = $installedEntry.PSChildName
    $searchRoot = $installedEntry.InstallLocation
    if ([string]::IsNullOrWhiteSpace($searchRoot) -or -not (Test-Path -LiteralPath $searchRoot)) {
      $icon = [string]$installedEntry.DisplayIcon
      if ($icon) {
        $icon = $icon -replace ',\s*\d+$', ''
        $icon = $icon.Trim('"')
        if (Test-Path -LiteralPath $icon) { $searchRoot = Split-Path -Parent $icon }
      }
    }
    if ([string]::IsNullOrWhiteSpace($searchRoot) -or -not (Test-Path -LiteralPath $searchRoot)) {
      throw "MSI registered RyanAI but did not expose a usable install location. Registry entry: $($installedEntry.PSPath). See $msiLog."
    }
  }

  $app = Get-ChildItem -LiteralPath $searchRoot -Filter '*.exe' -File -Recurse -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^(RyanAI|ryan-app)\.exe$' } |
    Select-Object -First 1
  if (-not $app) {
    throw "Installed application executable was not found under $searchRoot."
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
  if ($InstallerType -eq 'nsis') {
    $uninstaller = Join-Path $installRoot 'uninstall.exe'
    if (Test-Path -LiteralPath $uninstaller) {
      Write-Host 'Uninstalling smoke-test NSIS installation...'
      $uninstall = Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait -PassThru
      if ($uninstall.ExitCode -notin @(0, 3010)) {
        throw "NSIS uninstaller exited with code $($uninstall.ExitCode)."
      }
    }
  } elseif ($productCode -match '^\{[0-9A-Fa-f-]{36}\}$') {
    Write-Host "Uninstalling smoke-test MSI product $productCode..."
    $uninstall = Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/x', $productCode, '/qn', '/norestart') -Wait -PassThru
    if ($uninstall.ExitCode -notin @(0, 3010)) {
      throw "MSI uninstaller exited with code $($uninstall.ExitCode)."
    }
  }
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
