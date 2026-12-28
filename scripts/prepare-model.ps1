param([string]$Bin = (Join-Path (Split-Path $PSScriptRoot) 'target\next\release'))
$ErrorActionPreference = 'Stop'
$cache = [IO.Directory]::CreateDirectory((Join-Path (Split-Path $PSScriptRoot) 'target\embedding-assets')).FullName
$dest = [IO.Directory]::CreateDirectory((Join-Path $Bin 'search-model')).FullName
$model = 'https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78'
$runtime = 'https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/1.24.2/microsoft.ml.onnxruntime.1.24.2.nupkg'
$license = 'https://raw.githubusercontent.com/microsoft/unilm/0e31c7c09737df491e7ff74ded19614b884c52b4/LICENSE'

function Test-SearchAsset($Path, $Hash) {
    return ((Test-Path -LiteralPath $Path -PathType Leaf) -and (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -eq $Hash)
}
function Install-SearchAsset($Name, $Url, $Hash) {
    $out = Join-Path $dest $Name
    if (Test-SearchAsset $out $Hash) { return }
    $file = Join-Path $cache $Name
    if (!(Test-SearchAsset $file $Hash)) {
        Write-Host "Fetching $Name for local search..."
        $temp = "$file.part"
        curl.exe --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --max-time 600 --retry 2 $Url --output $temp
        if ($LASTEXITCODE -ne 0 -or !(Test-SearchAsset $temp $Hash)) { throw "Download or checksum failed for $Name" }
        Move-Item -LiteralPath $temp -Destination $file -Force
    }
    if ($Name -ne 'onnxruntime.nupkg') { Copy-Item -LiteralPath $file -Destination $out -Force }
}

Install-SearchAsset 'model_quantized.onnx' "$model/onnx/model_quantized.onnx" 'F80102D3F2A1229F387D3C81909990D8945513E347B0EAB049F7DE3C6F98C193'
Install-SearchAsset 'sentencepiece.bpe.model' 'https://huggingface.co/intfloat/multilingual-e5-small/resolve/614241f622f53c4eeff9890bdc4f31cfecc418b3/sentencepiece.bpe.model' 'CFC8146ABE2A0488E9E2A0C56DE7952F7C11AB059ECA145A0A727AFCE0DB2865'
Install-SearchAsset 'E5-LICENSE' $license '904DC4D8749877F1DBA1CDA48200D2462DCCBEB7C134D5E4EF6FA75E0198C8FE'
$native = [ordered]@{
    'runtimes/win-x64/native/onnxruntime.dll' = 'onnxruntime.dll'
    'runtimes/win-x64/native/onnxruntime_providers_shared.dll' = 'onnxruntime_providers_shared.dll'
    'LICENSE' = 'ONNX-LICENSE'
    'ThirdPartyNotices.txt' = 'ThirdPartyNotices.txt'
}
Install-SearchAsset 'onnxruntime.nupkg' $runtime '782564D3D68E87269EA1812CC94710AD06FE014FAF093F01A6F89D0BD58719D3'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead((Join-Path $cache 'onnxruntime.nupkg'))
try {
    foreach ($entry in $native.GetEnumerator()) {
        $out = Join-Path $dest $entry.Value
        $file = Join-Path $cache $entry.Value
        [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry($entry.Key), $file, $true)
        if (!(Test-SearchAsset $out (Get-FileHash -LiteralPath $file).Hash)) {
            Copy-Item -LiteralPath $file -Destination $out -Force
        }
    }
} finally { $archive.Dispose() }
Write-Host "Local search model ready in $dest"
