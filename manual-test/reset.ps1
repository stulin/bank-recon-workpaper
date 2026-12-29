# Remove only XLSX workpapers and JSON snapshots generated inside manual-test\out.
$ErrorActionPreference = 'Stop'
$suiteRoot = (Resolve-Path -LiteralPath $PSScriptRoot).Path
$outDir = Join-Path $suiteRoot 'out'
if (-not (Test-Path -LiteralPath $outDir -PathType Container)) {
    New-Item -ItemType Directory -Path $outDir | Out-Null
}
$resolvedOut = (Resolve-Path -LiteralPath $outDir).Path
if ([System.IO.Path]::GetDirectoryName($resolvedOut) -ne $suiteRoot) {
    throw "Refusing to clean unexpected directory: $resolvedOut"
}
$generated = Get-ChildItem -LiteralPath $resolvedOut -File |
    Where-Object { $_.Extension -in '.xlsx', '.json' }
foreach ($file in $generated) {
    Remove-Item -LiteralPath $file.FullName -Force
    Write-Output "Removed $($file.Name)"
}
Write-Output "Manual-test output is ready."
