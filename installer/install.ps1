# ArenaVault installer (per-user, no admin needed).
# - checks for Node.js (offers to install it with winget)
# - copies the app to %LOCALAPPDATA%\Programs\ArenaVault (keeps your data on upgrade)
# - builds ArenaVault.exe, adds Desktop + Start menu shortcuts
# - registers an uninstaller in Settings > Apps
$ErrorActionPreference = 'Stop'
$Host.UI.RawUI.WindowTitle = 'ArenaVault Setup'
$src = Split-Path $PSScriptRoot -Parent
$dest = Join-Path $env:LOCALAPPDATA 'Programs\ArenaVault'
$version = (Get-Content (Join-Path $src 'VERSION') -ErrorAction SilentlyContinue | Select-Object -First 1)
if (-not $version) { $version = '1.0.0' }

function Say($msg, $color = 'Gray') { Write-Host $msg -ForegroundColor $color }
Say ''
Say '   ArenaVault Setup' 'Yellow'
Say '   MTG Arena collection browser & deck builder' 'DarkGray'
Say ''

# 1) Node.js
function Find-Node {
    $c = Get-Command node -ErrorAction SilentlyContinue
    if ($c) { return $c.Source }
    foreach ($p in @("$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe", "$env:LOCALAPPDATA\Programs\nodejs\node.exe")) {
        if ($p -and (Test-Path $p)) { return $p }
    }
    return $null
}
$node = Find-Node
if (-not $node) {
    Say 'ArenaVault needs Node.js (free) to run, and it is not installed.' 'Yellow'
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if ($winget) {
        $ans = Read-Host 'Install Node.js LTS now with winget? [Y/n]'
        if ($ans -eq '' -or $ans -match '^[Yy]') {
            & winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
            $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
            $node = Find-Node
        }
    }
    if (-not $node) {
        Say 'Please install Node.js LTS from https://nodejs.org and then run this installer again.' 'Red'
        Start-Process 'https://nodejs.org'
        Read-Host 'Press Enter to close'
        exit 1
    }
}
Say ("[ok] Node.js found: " + $node) 'Green'

# 2) Copy files (never overwrite the user's data folder)
Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*ArenaVault*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
New-Item -ItemType Directory -Force -Path $dest | Out-Null
foreach ($item in @('server.js', 'ArenaVault.ico', 'VERSION', 'README.md', 'LICENSE', 'start.bat', 'public', 'scanner', 'installer')) {
    $p = Join-Path $src $item
    if (Test-Path $p) { Copy-Item $p -Destination $dest -Recurse -Force }
}
New-Item -ItemType Directory -Force -Path (Join-Path $dest 'data') | Out-Null
Say "[ok] Installed to $dest" 'Green'

# 3) Build ArenaVault.exe + shortcuts
$exe = Join-Path $dest 'ArenaVault.exe'
if (Test-Path $exe) { Remove-Item $exe -Force -ErrorAction SilentlyContinue }
& (Join-Path $dest 'scanner\build-exe.ps1') -Root $dest | Out-Null
if (-not (Test-Path $exe)) { throw 'Could not build ArenaVault.exe' }
Say '[ok] Desktop and Start menu shortcuts created' 'Green'

# 4) Register uninstaller (Settings > Apps > Installed apps)
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ArenaVault'
New-Item -Path $key -Force | Out-Null
$un = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $dest 'installer\uninstall.ps1') + '"'
Set-ItemProperty $key -Name DisplayName -Value 'ArenaVault'
Set-ItemProperty $key -Name DisplayVersion -Value $version
Set-ItemProperty $key -Name Publisher -Value 'GRiDDiM'
Set-ItemProperty $key -Name DisplayIcon -Value (Join-Path $dest 'ArenaVault.ico')
Set-ItemProperty $key -Name InstallLocation -Value $dest
Set-ItemProperty $key -Name UninstallString -Value $un
Set-ItemProperty $key -Name NoModify -Value 1 -Type DWord
Set-ItemProperty $key -Name NoRepair -Value 1 -Type DWord

Say ''
Say 'ArenaVault is installed! Launching it now...' 'Yellow'
Start-Process $exe
Start-Sleep -Seconds 2
