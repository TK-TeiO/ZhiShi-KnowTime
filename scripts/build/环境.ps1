$zhishiRoot=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$env:CARGO_HOME=Join-Path $zhishiRoot '.tools\cargo'
$env:RUSTUP_HOME=Join-Path $zhishiRoot '.tools\rustup'
$env:RUSTUP_TOOLCHAIN="1.94.0"

# Windows 沙箱可能在 Rust 进程初始化时弹窗。只在本地工具链上探测，不走 rustup 下载。
if ($IsWindows -and $env:CODEX_WINDOWS_SANDBOX_PACKAGE_FAMILY) {
    & {
        $cargo = Join-Path $env:RUSTUP_HOME "toolchains\${env:RUSTUP_TOOLCHAIN}-x86_64-pc-windows-msvc\bin\cargo.exe"
        if (!(Test-Path -LiteralPath $cargo -PathType Leaf)) { return }
        if (!('Zhishi.RustStartup' -as [type])) {
            Add-Type -Namespace Zhishi -Name RustStartup -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("kernel32.dll")] public static extern uint GetErrorMode();
[System.Runtime.InteropServices.DllImport("kernel32.dll")] public static extern uint SetErrorMode(uint mode);
'@ -ErrorAction Stop
        }
        $mode = [Zhishi.RustStartup]::GetErrorMode()
        try {
            # SEM_FAILCRITICALERRORS 让子进程把启动错误返回命令行。
            [void][Zhishi.RustStartup]::SetErrorMode($mode -bor 1)
            $PSNativeCommandUseErrorActionPreference = $false
            & $cargo --version | Out-Null
            if ($LASTEXITCODE -eq 0xC0000142) {
                throw 'Cargo 在当前 Windows 环境中初始化失败 (0xC0000142)。请勿在同一沙箱反复重试。经授权后，在普通用户环境运行所需的 Rust 命令。'
            }
            if ($LASTEXITCODE -ne 0) { throw ('Cargo 启动检查失败，退出码 0x{0:X8}' -f $LASTEXITCODE) }
        } finally {
            [void][Zhishi.RustStartup]::SetErrorMode($mode)
        }
    }
}

$env:Path="$env:CARGO_HOME\bin;$env:Path"
$env:CARGO_BUILD_JOBS="6"
$env:TEMP=Join-Path $zhishiRoot '.tools'
$env:TMP=$env:TEMP
$speechLib=Join-Path $zhishiRoot '.tools\speech-local\shared\lib'
if (Test-Path -LiteralPath (Join-Path $speechLib 'sherpa-onnx-c-api.lib')) {
    $env:SHERPA_ONNX_LIB_DIR=$speechLib
}
