# Build first. The portable ZIP contains an explicit allowlist, never the user's workspaces.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$files = [ordered]@{
    'Ataraxia.cmd' = 'Ataraxia.cmd'
    'README.md' = 'docs\WINDOWS.md'
    'scripts/start.ps1' = 'scripts\start.ps1'
    'docs/API.md' = 'docs\API.md'
    'skills/ataraxia/SKILL.md' = 'skills\ataraxia\SKILL.md'
}
foreach ($name in 'desktop','daemon','mcp') {
    $files["bin/ataraxia-$name.exe"] = "target\next\release\ataraxia-$name.exe"
}
foreach ($name in 'model_quantized.onnx','sentencepiece.bpe.model','onnxruntime.dll','onnxruntime_providers_shared.dll','E5-LICENSE','ONNX-LICENSE','ThirdPartyNotices.txt') {
    $files["bin/search-model/$name"] = "target\next\release\search-model\$name"
}
foreach ($file in $files.Values) {
    if (!(Test-Path -LiteralPath (Join-Path $root $file) -PathType Leaf)) { throw "Missing $file" }
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$dest = [IO.Directory]::CreateDirectory((Join-Path $root 'deliverables')).FullName
$target = Join-Path $dest 'Ataraxia-Windows-x64.zip'
$temp = Join-Path $dest ("Ataraxia-" + [Guid]::NewGuid().ToString('N') + '.tmp')
$archive = [IO.Compression.ZipFile]::Open($temp, [IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($entry in $files.GetEnumerator()) {
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $archive, (Join-Path $root $entry.Value), ("Ataraxia/" + $entry.Key)
        ) | Out-Null
    }
} finally { $archive.Dispose() }
Move-Item -LiteralPath $temp -Destination $target -Force
Get-Item -LiteralPath $target | Select-Object FullName, Length
