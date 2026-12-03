# Removes ArenaVault (shortcuts, program files, Apps entry). Asks before deleting your saved decks.
$ErrorActionPreference = 'SilentlyContinue'
$dest = Join-Path $env:LOCALAPPDATA 'Programs\ArenaVault'
Add-Type -AssemblyName System.Windows.Forms
$r = [System.Windows.Forms.MessageBox]::Show('Uninstall ArenaVault?', 'ArenaVault', 'YesNo', 'Question')
if ($r -ne 'Yes') { exit 0 }
$keep = [System.Windows.Forms.MessageBox]::Show("Keep your saved decks and synced collection?`n(Choose No to delete everything.)", 'ArenaVault', 'YesNo', 'Question')

Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*ArenaVault*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Start-Sleep -Milliseconds 800
Remove-Item (Join-Path ([Environment]::GetFolderPath('Desktop')) 'ArenaVault.lnk') -Force
Remove-Item (Join-Path ([Environment]::GetFolderPath('Programs')) 'ArenaVault.lnk') -Force
Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ArenaVault' -Recurse -Force

if ($keep -eq 'Yes') {
    Get-ChildItem $dest | Where-Object { $_.Name -ne 'data' } | Remove-Item -Recurse -Force
    Remove-Item (Join-Path $dest 'data\browser-profile') -Recurse -Force
    Remove-Item (Join-Path $dest 'data\img') -Recurse -Force
    [System.Windows.Forms.MessageBox]::Show("ArenaVault was removed. Your decks and collection are kept in:`n$dest\data", 'ArenaVault') | Out-Null
} else {
    # Can't delete the folder we're running from until we exit: hand off to a short-lived cmd.
    Start-Process cmd.exe -ArgumentList "/c timeout /t 2 >nul & rmdir /s /q `"$dest`"" -WindowStyle Hidden
    [System.Windows.Forms.MessageBox]::Show('ArenaVault was removed.', 'ArenaVault') | Out-Null
}
