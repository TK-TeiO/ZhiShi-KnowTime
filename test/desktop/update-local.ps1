# Run with pwsh -NoProfile -File test/desktop/update-local.ps1. No application is launched.
$ErrorActionPreference='Stop'
$base=[IO.Directory]::CreateTempSubdirectory('update-trial-').FullName
$script=Join-Path $base 'scripts/build/update-local.ps1'
$primary=Join-Path $base '知时.exe'
$second=Join-Path $base 'src-tauri\target\debug\zhishi.exe'
$candidate=Join-Path $base '.tools\test\zhishi.exe'
$active=Join-Path $base '.tools\updates\active.json'
$status=[IO.Path]::ChangeExtension($primary,'update-status')
$template=Get-Content -LiteralPath (Join-Path $PSScriptRoot '../../scripts/build/update-local.ps1') -Raw -Encoding utf8
$copy='Copy-ProgramFile $source $path'
function Assert-Trial($condition,[string]$why){if(!$condition){throw $why}}
function Set-Trial([string]$fault=''){
    $body=$template.Replace($copy,($copy+"`n"+$fault))
    [IO.File]::WriteAllText($script,$body)
}
function Invoke-Trial {
    & $script -Candidate $candidate -Hash $digest -WaitSeconds 0
}
function Assert-Failure([scriptblock]$action,[string]$message){
    try{& $action}catch{if($_.Exception.Message -notlike "*$message*"){throw};return}
    throw "预期失败未发生 $message"
}
function Assert-Original {
    Assert-Trial (([IO.File]::ReadAllText($primary) -eq 'old-A') -and
        ([IO.File]::ReadAllText($second) -eq 'old-B')) '未还原两份旧文件'
}
function Start-InterruptedTrial {
    Set-Trial 'if($i -eq 0){[Environment]::Exit(91)}'
    $PSNativeCommandUseErrorActionPreference=$false
    & pwsh -NoProfile -NonInteractive -File $script -Candidate $candidate -Hash $digest -WaitSeconds 0
    Assert-Trial ($LASTEXITCODE -eq 91 -and (Test-Path -LiteralPath $active)) '中断前未生成恢复记录'
    Set-Trial
}
try{
    foreach($file in @($second,$candidate,$script)){
        [void][IO.Directory]::CreateDirectory((Split-Path $file))
    }
    $fixture=Get-ChildItem "$PSHOME\*.dll","$env:SystemRoot\System32\curl.exe" -ErrorAction SilentlyContinue |
        Where-Object {$_.VersionInfo.FileVersion -match '^\d+\.\d+\.\d+$'} | Sort-Object Length | Select-Object -First 1
    Assert-Trial ($null -ne $fixture) '没有可用的三段版本号测试样本'
    $v=$fixture.VersionInfo.FileVersion
    [IO.File]::WriteAllText((Join-Path $base 'package.json'),(@{version=$v} | ConvertTo-Json))
    Copy-Item -LiteralPath $fixture.FullName -Destination $candidate
    $digest=(Get-FileHash -LiteralPath $candidate).Hash
    [IO.File]::WriteAllText($primary,'old-A')
    [IO.File]::WriteAllText($second,'old-B')
    Set-Trial
    & $script -RecoverOnly
    Assert-Failure { & $script -Candidate $candidate -Hash ('0'*64) } '哈希不匹配'
    $held=[IO.File]::Open($primary,'Open','ReadWrite','None')
    try{Assert-Failure {Invoke-Trial} '仍被占用'}finally{$held.Dispose()}
    Assert-Original
    Write-Output 'PASS 拒绝错误哈希和占用更新'

    $cargo=Join-Path $base '.tools\desktop-build\debug\zhishi.exe'
    [void][IO.Directory]::CreateDirectory((Split-Path $cargo))
    New-Item -ItemType HardLink -Path $cargo -Target $candidate | Out-Null
    try{
        Assert-Failure {Invoke-Trial} '更新路径包含链接'
        Assert-Failure { & $script -Candidate $cargo -Hash ('0'*64) } '哈希不匹配'
        $held=[IO.File]::Open($primary,'Open','ReadWrite','None')
        try{Assert-Failure { & $script -Candidate $cargo -Hash $digest -WaitSeconds 0 } '仍被占用'}finally{$held.Dispose()}
        Assert-Trial (!(Get-ChildItem -LiteralPath (Join-Path $base '.tools') -Filter 'candidate-*.exe')) '快照未清理'
        Assert-Original
    }finally{Remove-Item -LiteralPath $cargo}
    Write-Output 'PASS 仅接收固定 Cargo 构建硬链接，校验并清理普通文件快照'

    [IO.File]::WriteAllText($script,$template.Replace('32MB','[long]::MaxValue - 1GB'))
    Assert-Failure {Invoke-Trial} '空间不足'
    Assert-Original
    Write-Output 'PASS 模拟磁盘余量不足'

    Set-Trial 'if($i -eq 1){[IO.File]::WriteAllText($path,"partial");throw "simulated failure"}'
    $held=[IO.File]::Open($status,'OpenOrCreate','ReadWrite','None')
    try{Assert-Failure {Invoke-Trial} 'simulated failure'}finally{$held.Dispose()}
    Assert-Original
    Assert-Trial (!(Test-Path -LiteralPath $active)) '已恢复的记录未归档'
    Assert-Trial ((Get-Content ([IO.Path]::ChangeExtension($second,'update-status'))) -eq "restored $v") '第二份状态未更新'
    Write-Output 'PASS 状态锁定和目标半写入仍恢复两份'

    Set-Trial 'if($i -eq 1){[IO.File]::WriteAllText((Join-Path $folder "知时.exe"),"corrupt");throw "broken"}'
    Assert-Failure {Invoke-Trial} '原备份校验失败'
    Assert-Trial ([IO.File]::ReadAllText($second) -eq 'old-B') '一份失败阻断了另一份恢复'
    $journal=Get-Content -LiteralPath $active -Raw | ConvertFrom-Json
    $backup=Join-Path (Split-Path $active) $journal.id '知时.exe'
    [IO.File]::WriteAllText($backup,'old-A')
    Set-Trial
    & $script -RecoverOnly
    Assert-Original
    Write-Output 'PASS 损坏备份隔离及重试'

    Start-InterruptedTrial
    Assert-Failure {Invoke-Trial} '已恢复上次中断'
    Assert-Original
    Start-InterruptedTrial
    [IO.File]::WriteAllText($primary,'other')
    Assert-Failure { & $script -RecoverOnly } '保留现场'
    Assert-Trial ([IO.File]::ReadAllText($primary) -eq 'other') '误覆盖未知文件'
    Copy-Item -LiteralPath $candidate -Destination $primary -Force
    & $script -RecoverOnly
    Assert-Original
    Write-Output 'PASS 子进程退出后重入、陌生版本保护和独立恢复'

    [IO.File]::Delete($second)
    Set-Trial 'if($i -eq 1){throw "new file trial"}'
    Assert-Failure {Invoke-Trial} 'new file trial'
    Assert-Trial (!(Test-Path -LiteralPath $second)) '未收回新建副本'
    Set-Trial
    Invoke-Trial
    foreach($item in @($primary,$second)){
        Assert-Trial ((Get-FileHash -LiteralPath $item).Hash -eq $digest) '更新校验不符'
    }
    Assert-Trial (!(Test-Path -LiteralPath $active)) '成功更新未归档'
    Assert-Trial ((Get-Content -LiteralPath $status) -eq "ok $v") '更新状态不符'
    Write-Output 'PASS 新建副本回收、正常更新和归档'
}finally{
    $resolved=(Resolve-Path -LiteralPath $base).Path
    if($resolved -eq $base -and (Split-Path $resolved -Parent) -eq [IO.Path]::GetTempPath().TrimEnd('\') -and
       (Split-Path $resolved -Leaf) -like 'update-trial-*'){
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
