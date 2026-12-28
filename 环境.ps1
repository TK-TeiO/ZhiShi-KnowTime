$env:CARGO_HOME=Join-Path $PSScriptRoot '.tools\cargo'
$env:RUSTUP_HOME=Join-Path $PSScriptRoot '.tools\rustup'
$env:Path="$env:CARGO_HOME\bin;$env:Path"
$env:CARGO_BUILD_JOBS="6"
$env:RUSTUP_TOOLCHAIN="1.94.0"
$env:TEMP=Join-Path $PSScriptRoot '.tools'
$env:TMP=$env:TEMP
$speechLib=Join-Path $PSScriptRoot '.tools\speech-local\shared\lib'
if (Test-Path -LiteralPath (Join-Path $speechLib 'sherpa-onnx-c-api.lib')) {
    $env:SHERPA_ONNX_LIB_DIR=$speechLib
}
