param([string]$Model)
$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot
$runtime = Join-Path $project 'node_modules/electron/dist/electron.exe'
if (!(Test-Path -LiteralPath $runtime)) {
    $runtime = Join-Path $project 'node_modules/.workbench-electron-test/electron.exe'
}
if (!(Test-Path -LiteralPath $runtime)) {
    node (Join-Path $project 'node_modules/electron/install.js')
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    $runtime = Join-Path $project 'node_modules/electron/dist/electron.exe'
}
$launchArgs = @('.')
if ($Model) {
    $modelPath = (Resolve-Path -LiteralPath $Model).Path
    $launchArgs += ('"--model=' + $modelPath + '"')
}
Start-Process -FilePath $runtime -ArgumentList $launchArgs -WorkingDirectory $project -WindowStyle Normal
