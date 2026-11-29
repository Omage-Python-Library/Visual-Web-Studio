# Silent install -> start -> uninstall smoke test for the NSIS installer, plus a start test of the portable ZIP.
# It only touches a temporary folder and the shortcuts the installer itself creates.
# Run from the repository root after "npm run build:win". This is a test on the CI runner, not on your own PC.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$setup = (Resolve-Path "dist\Visual-Web-Studio-Setup-$version.exe").Path
$zip = (Resolve-Path "dist\Visual-Web-Studio-Portable-$version.zip").Path
$tempBase = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
$root = Join-Path $tempBase 'vws-smoke'
$install = Join-Path $root 'app'
$portable = Join-Path $root 'portable'
$userData = Join-Path $root 'userdata'
$productName = 'Visual Web Studio'
$startMenuLnk = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\$productName.lnk"
$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) "$productName.lnk"
$results = New-Object System.Collections.Generic.List[string]

function Pass($msg) { $results.Add("PASS  $msg"); Write-Host "PASS  $msg" }
function Fail($msg) { throw "FAIL  $msg" }
function Assert($cond, $msg) { if ($cond) { Pass $msg } else { Fail $msg } }

function Start-AndCheck($exe, $label) {
  $p = Start-Process -FilePath $exe -ArgumentList "--user-data-dir=`"$userData`"" -PassThru
  try {
    Start-Sleep -Seconds 15
    $p.Refresh()
    Assert (-not $p.HasExited) "${label}: process still running after 15 s"
    if ($p.MainWindowHandle -ne 0) { Pass "${label}: main window exists" } else { Write-Host "NOTE  ${label}: no main window handle (not a failure on a headless runner)" }
  } finally {
    if (-not $p.HasExited) { & taskkill /PID $p.Id /T /F | Out-Null }
  }
}

try {
  if (Test-Path $root) { Remove-Item -Recurse -Force $root }   # our own temp folder only
  New-Item -ItemType Directory -Path $root | Out-Null

  # 1. Silent install into a temporary folder (/D must be last and unquoted).
  $p = Start-Process -FilePath $setup -ArgumentList '/S', "/D=$install" -Wait -PassThru
  Assert ($p.ExitCode -eq 0) "installer exit code 0 (was $($p.ExitCode))"
  $exe = Join-Path $install "$productName.exe"
  Assert (Test-Path $exe) "installed executable exists"
  Assert (Test-Path (Join-Path $install 'resources\app.asar')) "app.asar installed"
  Assert (Test-Path (Join-Path $install "Uninstall $productName.exe")) "uninstaller installed"
  Assert (Test-Path $startMenuLnk) "Start Menu shortcut created"
  Assert (Test-Path $desktopLnk) "Desktop shortcut created"
  $target = (New-Object -ComObject WScript.Shell).CreateShortcut($startMenuLnk).TargetPath
  Assert ($target -eq $exe) "Start Menu shortcut points to the installed executable"

  # 2. Start the installed application.
  Get-Process -Name $productName -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$install*" } | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-AndCheck $exe 'installed app'
  Assert (Test-Path $userData) "user data folder was created by the app"

  # 3. Uninstall silently; "_?=" makes the uninstaller wait for itself to finish.
  $p = Start-Process -FilePath (Join-Path $install "Uninstall $productName.exe") -ArgumentList '/S', "_?=$install" -Wait -PassThru
  Assert ($p.ExitCode -eq 0) "uninstaller exit code 0 (was $($p.ExitCode))"
  Assert (-not (Test-Path $exe)) "executable removed by uninstall"
  Assert (-not (Test-Path $startMenuLnk)) "Start Menu shortcut removed"
  Assert (-not (Test-Path $desktopLnk)) "Desktop shortcut removed"
  Assert (Test-Path $userData) "user data preserved after uninstall"

  # 4. Portable ZIP: extract and start; it must not create shortcuts.
  [System.IO.Compression.ZipFile]::ExtractToDirectory($zip, $portable)
  Start-AndCheck (Join-Path $portable "$productName.exe") 'portable ZIP'
  Assert (-not (Test-Path $startMenuLnk)) "portable ZIP created no Start Menu shortcut"
  Assert (-not (Test-Path $desktopLnk)) "portable ZIP created no Desktop shortcut"
}
finally {
  # Safety net: stop anything still running from our folder, remove leftover shortcuts of this test, delete the temp folder.
  Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue
  $uninst = Join-Path $install "Uninstall $productName.exe"
  if (Test-Path $uninst) { Start-Process -FilePath $uninst -ArgumentList '/S', "_?=$install" -Wait | Out-Null }
  Remove-Item -Force -ErrorAction SilentlyContinue $startMenuLnk, $desktopLnk
  if (Test-Path $root) { Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $root }
  if ($env:GITHUB_STEP_SUMMARY) {
    "### Windows smoke test (CI runner)`n" + ($results | ForEach-Object { "- $_" } | Out-String) | Add-Content $env:GITHUB_STEP_SUMMARY
  }
}
Write-Host 'Smoke test finished.'
