# 编译知时。-BuildOnly 仅生成候选程序，便于验证后再更新。
param([switch]$BuildOnly)
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    if (Test-Path -LiteralPath '.tools\cargo\bin\cargo.exe') { . .\环境.ps1 }
    & .\node_modules\.bin\tsc.cmd --noEmit
    if ($LASTEXITCODE) { throw 'TypeScript 检查失败' }
    & .\node_modules\.bin\vite.cmd build --logLevel warn
    if ($LASTEXITCODE) { throw '界面构建失败' }
    cargo build --manifest-path src-tauri/Cargo.toml --locked --features custom-protocol
    if ($LASTEXITCODE) { throw '桌面程序编译失败' }
    $source = 'src-tauri\target\debug\zhishi.exe'
    if ($BuildOnly) {
        Get-Item -LiteralPath $source | Select-Object Name,Length,LastWriteTime
    } else {
        Copy-Item -LiteralPath $source -Destination '知时.exe' -Force
        Get-Item -LiteralPath '知时.exe' | Select-Object Name,Length,LastWriteTime
    }
} finally { Pop-Location }
