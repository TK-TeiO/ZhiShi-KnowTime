# 编译知时。-BuildOnly 仅生成候选程序，便于验证后再更新。
param([switch]$BuildOnly)
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
try {
    if (Test-Path -LiteralPath '.tools\cargo\bin\cargo.exe') { . .\scripts\build\环境.ps1 }
    & .\node_modules\.bin\tsc.cmd --noEmit
    if ($LASTEXITCODE) { throw 'TypeScript 检查失败' }
    & .\node_modules\.bin\vite.cmd build --logLevel warn
    if ($LASTEXITCODE) { throw '界面构建失败' }
    node scripts/checks/check-assets.mjs --dist
    if ($LASTEXITCODE) { throw '界面资源核对失败' }
    $target='.tools\desktop-build'
    cargo build --manifest-path src-tauri/Cargo.toml --locked --features custom-protocol --bin zhishi --target-dir $target
    if ($LASTEXITCODE) { throw '桌面程序编译失败' }
    $source = Join-Path $target 'debug\zhishi.exe'
    if ($BuildOnly) {
        Get-Item -LiteralPath $source | Select-Object Name,Length,LastWriteTime
    } else {
        & .\scripts\build\update-local.ps1 -Candidate $source -Hash (Get-FileHash -LiteralPath $source).Hash
        Get-Item -LiteralPath '知时.exe' | Select-Object Name,Length,LastWriteTime
    }
} finally { Pop-Location }
