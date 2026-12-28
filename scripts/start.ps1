param([switch]$BackgroundOnly)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$bin = Join-Path $root 'bin'
if (!(Test-Path -LiteralPath (Join-Path $bin 'ataraxia-desktop.exe'))) {
    $bin = Join-Path $root 'target\next\release'
}
$daemon = Join-Path $bin 'ataraxia-daemon.exe'
$desktop = Join-Path $bin 'ataraxia-desktop.exe'
$bridge = Join-Path $bin 'ataraxia-mcp.exe'
$prior = Join-Path $root 'data\native\core.sqlite'
$legacy = Join-Path $root 'data\ataraxia.sqlite'
$env:ATARAXIA_HOME = Join-Path $root 'data\desktop'
$db = Join-Path $env:ATARAXIA_HOME 'core.sqlite'
foreach ($file in @($daemon,$desktop,$bridge)) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Run scripts\build.ps1 first. Missing $file" }
}
# The previous database remains usable. Import into a separate file exactly once.
if (!(Test-Path -LiteralPath $db)) {
    & $daemon --upgrade $prior $legacy
    if ($LASTEXITCODE -ne 0) { throw 'Could not prepare desktop data. Previous stores were not modified.' }
}
# Windows PowerShell may wait for the entire process tree of a piped command.
# Launch the long-lived daemon explicitly and keep the probe a short-lived client.
function Test-AtaraxiaService {
    $reply = '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_projects","arguments":{}}}' | & $bridge | ConvertFrom-Json
    return ($LASTEXITCODE -eq 0 -and $reply.result.isError -eq $false)
}
$env:ATARAXIA_AUTOSTART = '0'
if (!(Test-AtaraxiaService)) {
    Start-Process -FilePath $daemon -WindowStyle Hidden
    $deadline = [DateTime]::UtcNow.AddSeconds(8)
    while (!(Test-AtaraxiaService)) {
        if ([DateTime]::UtcNow -ge $deadline) { throw 'Ataraxia service did not become ready within 8 seconds.' }
        Start-Sleep -Milliseconds 120
    }
}
$env:ATARAXIA_AUTOSTART = '1'
Write-Output "Ataraxia ready. $db"
if (!$BackgroundOnly) { Start-Process -FilePath $desktop }
