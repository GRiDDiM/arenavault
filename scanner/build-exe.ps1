# Builds ArenaVault.exe with the C# compiler that ships with Windows, then makes
# Desktop and Start menu shortcuts. Runs automatically once; safe to run again.
param([string]$Root = (Split-Path $PSScriptRoot -Parent))
$ErrorActionPreference = 'Stop'
$exe = Join-Path $Root 'ArenaVault.exe'
$ico = Join-Path $Root 'ArenaVault.ico'
$src = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'Launcher.cs'))

$provider = New-Object Microsoft.CSharp.CSharpCodeProvider
$cp = New-Object System.CodeDom.Compiler.CompilerParameters
$cp.GenerateExecutable = $true
$cp.OutputAssembly = $exe
$cp.CompilerOptions = '/target:winexe /optimize'
if (Test-Path $ico) { $cp.CompilerOptions += " /win32icon:`"$ico`"" }
[void]$cp.ReferencedAssemblies.Add('System.dll')
[void]$cp.ReferencedAssemblies.Add('System.Windows.Forms.dll')
$res = $provider.CompileAssemblyFromSource($cp, $src)
if ($res.Errors.HasErrors) {
    $msg = ($res.Errors | ForEach-Object { $_.ToString() }) -join "`n"
    throw "Compile failed: $msg"
}

$shell = New-Object -ComObject WScript.Shell
$targets = @(
    (Join-Path ([Environment]::GetFolderPath('Desktop')) 'ArenaVault.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Programs')) 'ArenaVault.lnk')
)
foreach ($lnkPath in $targets) {
    $lnk = $shell.CreateShortcut($lnkPath)
    $lnk.TargetPath = $exe
    $lnk.WorkingDirectory = $Root
    $lnk.IconLocation = "$ico,0"
    $lnk.Description = 'ArenaVault - MTG Arena collection & deck builder'
    $lnk.Save()
}
'ok'
