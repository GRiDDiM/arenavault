param([string]$IdsFile = "", [string]$OutFile = "")
$ErrorActionPreference = 'Stop'
try {
    $src = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'ArenaScan.cs'))
    if (-not ('ArenaScan' -as [type])) { Add-Type -TypeDefinition $src -Language CSharp }
    $json = [ArenaScan]::Run($IdsFile)
} catch {
    $msg = ($_.Exception.Message -replace '\\', '/' -replace '"', "'" -replace "`r?`n", ' ')
    $json = '{"error":"Scanner failed: ' + $msg + '"}'
}
if ($OutFile) { [IO.File]::WriteAllText($OutFile, $json) } else { $json }
