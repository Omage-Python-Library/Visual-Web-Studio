# Validates the Windows build output in .\dist (run from the repository root, after "npm run build:win").
# Checks file names, sizes, the portable ZIP layout and the contents of app.asar.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$setup = "dist\Visual-Web-Studio-Setup-$version.exe"
$zip = "dist\Visual-Web-Studio-Portable-$version.zip"
$minBytes = 40MB   # an Electron app is far larger; this only catches empty or truncated files
$failures = @()

foreach ($f in @($setup, $zip)) {
  if (-not (Test-Path $f)) { $failures += "Missing file: $f"; continue }
  $len = (Get-Item $f).Length
  Write-Host ("{0}  {1:N1} MB" -f $f, ($len / 1MB))
  if ($len -lt $minBytes) { $failures += "$f is suspiciously small ($len bytes)" }
}

# The installer must start with the PE header "MZ".
if (Test-Path $setup) {
  $fs = [System.IO.File]::OpenRead((Resolve-Path $setup).Path)
  try { $head = New-Object byte[] 2; [void]$fs.Read($head, 0, 2) } finally { $fs.Dispose() }
  if ($head[0] -ne 0x4D -or $head[1] -ne 0x5A) { $failures += "$setup is not a Windows executable" }
}

# Portable ZIP layout.
if (Test-Path $zip) {
  $archive = [System.IO.Compression.ZipFile]::OpenRead((Resolve-Path $zip).Path)
  try {
    $names = $archive.Entries | ForEach-Object { $_.FullName.Replace('\', '/') }
    foreach ($need in @('Visual Web Studio.exe', 'resources/app.asar', 'resources.pak', 'icudtl.dat')) {
      if ($names -notcontains $need) { $failures += "ZIP is missing: $need" }
    }
    Write-Host ("ZIP entries: {0}" -f $names.Count)
  } finally { $archive.Dispose() }
}

# Application files packed into app.asar (taken from the unpacked build next to the artifacts).
$asar = 'dist\win-unpacked\resources\app.asar'
if (-not (Test-Path $asar)) {
  $failures += "Missing $asar (needed to check the packed application files)"
} else {
  $asarPath = (Resolve-Path $asar).Path
  $listing = node -e "const a=require('@electron/asar');console.log(a.listPackage(process.argv[1]).join('\n'))" $asarPath
  $entries = $listing | ForEach-Object { $_.Replace('\', '/') }
  foreach ($need in @('/package.json', '/src/main/main.cjs', '/src/main/preload.cjs', '/src/renderer/index.html', '/src/core/tree.js', '/assets/icon.png')) {
    if ($entries -notcontains $need) { $failures += "app.asar is missing: $need" }
  }
  foreach ($bad in @('/test/', '/docs/', '/.github/', '/scripts/')) {
    if ($entries | Where-Object { $_.StartsWith($bad) }) { $failures += "app.asar must not contain $bad" }
  }
  Write-Host ("app.asar entries: {0}" -f $entries.Count)
}

if ($failures.Count -gt 0) {
  $failures | ForEach-Object { Write-Host "::error::$_" }
  exit 1
}
Write-Host 'Distribution files look complete.'
