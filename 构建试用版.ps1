# 在项目目录编译两份独立的 Windows 试用程序。
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    if (Test-Path -LiteralPath '.tools\cargo\bin\cargo.exe') { . .\环境.ps1 }
    foreach ($lite in @($true, $false)) {
        $features = if ($lite) { 'custom-protocol,lite' } else { 'custom-protocol' }
        $name = if ($lite) { '知时-无桌宠.exe' } else { '知时.exe' }
        & .\node_modules\.bin\tsc.cmd --noEmit
        if ($LASTEXITCODE) { throw 'TypeScript 检查失败' }
        $mode = if ($lite) { 'lite' } else { 'production' }
        & .\node_modules\.bin\vite.cmd build --mode $mode
        if ($LASTEXITCODE) { throw '界面构建失败' }
        cargo build --manifest-path src-tauri/Cargo.toml --locked --features $features
        if ($LASTEXITCODE) { throw '桌面程序编译失败' }
        Copy-Item -LiteralPath 'src-tauri\target\debug\zhishi.exe' -Destination $name -Force
        Get-Item -LiteralPath $name | Select-Object Name,Length,LastWriteTime
    }
} finally { Pop-Location }
