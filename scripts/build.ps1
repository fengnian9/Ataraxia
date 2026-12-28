param([switch]$SkipInstall, [switch]$SkipModel)
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot)
try {
    $env:CARGO_TARGET_DIR=Join-Path $PWD 'target\next'
    if (!$SkipInstall) {
        npm.cmd --prefix frontend ci
        if ($LASTEXITCODE -ne 0) { throw 'Frontend install failed.' }
    }
    npm.cmd --prefix frontend run build
    if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
    cargo build --workspace --release --locked
    if ($LASTEXITCODE -ne 0) { throw 'Release build failed. Check for running copies of the application.' }
    $env:ATARAXIA_BIN=Join-Path $env:CARGO_TARGET_DIR 'release'
    if ($SkipModel) {
        node scripts/smoke.mjs
    } else {
        & "$PSScriptRoot\prepare-model.ps1" -Bin $env:ATARAXIA_BIN
        node scripts/smoke.mjs --model
    }
    if ($LASTEXITCODE -ne 0) { throw 'MCP integration test failed.' }
} finally { Pop-Location }
