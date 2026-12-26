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
$installed = $false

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
    # WiX owns the MSI install directory. Do not pass the NSIS-only /D path
    # or assume a non-standard INSTALLDIR property.
    $arguments = '/i "{0}" /qn /norestart /L*v "{1}"' -f $installer, $msiLog
    $install = Start-Process -FilePath 'msiexec.exe' -ArgumentList $arguments -Wait -PassThru
  }

  if ($install.ExitCode -notin @(0, 3010)) {
    throw "$InstallerType installer exited with code $($install.ExitCode). See $msiLog for MSI diagnostics."
  }
  $installed = $true

  $searchRoots = @()
  if ($InstallerType -eq 'nsis') {
    $searchRoots += $installRoot
  } else {
    $uninstallKeys = @(
      'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
      'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )
    $entries = @(
      Get-ItemProperty -Path $uninstallKeys -ErrorAction SilentlyContinue |
        Where-Object { $_.DisplayName -match '^RyanAI(?:\s|$)' }
    )
    $entry = $entries | Select-Object -First 1
    if (-not $entry) {
      throw "MSI returned success but no RyanAI uninstall registration was found. See $msiLog."
    }

    if ($entry.PSChildName -match '^\{[0-9A-Fa-f-]{36}\}$') {
      $productCode = $entry.PSChildName
    }
    if (-not [string]::IsNullOrWhiteSpace([string]$entry.InstallLocation)) {
      $searchRoots += [string]$entry.InstallLocation
    }

    $iconPath = [string]$entry.DisplayIcon
    if ($iconPath) {
      $iconPath = $iconPath -replace ',\s*\d+$', ''
      $iconPath = $iconPath.Trim('"')
      if (Test-Path -LiteralPath $iconPath -PathType Leaf) {
        $iconItem = Get-Item -LiteralPath $iconPath
        if ($iconItem.Name -match '^(RyanAI|ryan-app)\.exe$') {
          $searchRoots += $iconItem.DirectoryName
        }
      }
      if (Test-Path -LiteralPath $iconPath -PathType Leaf) {
        $searchRoots += (Split-Path -Parent $iconPath)
      }
    }

    $searchRoots += (Join-Path $env:ProgramFiles 'RyanAI')
    $programFilesX86 = [Environment]::GetFolderPath('ProgramFilesX86')
    if ($programFilesX86) {
      $searchRoots += (Join-Path $programFilesX86 'RyanAI')
    }
  }

  $app = $null
  foreach ($root in ($searchRoots | Where-Object { $_ } | Select-Object -Unique)) {
    if (-not (Test-Path -LiteralPath $root -PathType Container)) { continue }
    $app = Get-ChildItem -LiteralPath $root -Filter '*.exe' -File -Recurse -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -match '^(RyanAI|ryan-app)\.exe$' } |
      Select-Object -First 1
    if ($app) { break }
  }
  if (-not $app) {
    $checked = ($searchRoots | Where-Object { $_ } | Select-Object -Unique) -join '; '
    throw "Installed application executable was not found. Checked: $checked. See $msiLog."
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
  if ($installed -and $InstallerType -eq 'nsis') {
    $uninstaller = Join-Path $installRoot 'uninstall.exe'
    if (-not (Test-Path -LiteralPath $uninstaller)) {
      throw 'NSIS uninstall.exe was not found; installation is incomplete.'
    }
    Write-Host 'Uninstalling smoke-test NSIS installation...'
    $uninstall = Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait -PassThru
    if ($uninstall.ExitCode -notin @(0, 3010)) {
      throw "NSIS uninstaller exited with code $($uninstall.ExitCode)."
    }
  } elseif ($installed -and $InstallerType -eq 'msi') {
    if ([string]::IsNullOrWhiteSpace($productCode)) {
      throw 'MSI install succeeded but its product code could not be resolved; refusing to report an unverified uninstall.'
    }
    Write-Host "Uninstalling smoke-test MSI product $productCode..."
    $arguments = '/x {0} /qn /norestart' -f $productCode
    $uninstall = Start-Process -FilePath 'msiexec.exe' -ArgumentList $arguments -Wait -PassThru
    if ($uninstall.ExitCode -notin @(0, 3010)) {
      throw "MSI uninstaller exited with code $($uninstall.ExitCode)."
    }
    $remaining = Get-ItemProperty -Path @(
      'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
      'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
    ) -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -eq $productCode }
    if ($remaining) { throw 'MSI product remains registered after uninstall.' }
  }

  if (Test-Path -LiteralPath $installRoot) {
    Remove-Item -LiteralPath $installRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}

Write-Host "PASS: $Architecture $InstallerType package installed, launched, stayed alive, and uninstalled."
