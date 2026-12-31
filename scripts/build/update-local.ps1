# 本机开发版更新。只处理本项目的两份程序，不强制退出正在使用的进程。
[CmdletBinding(DefaultParameterSetName='Install')]
param([Parameter(Mandatory,ParameterSetName='Install')][string]$Candidate,
      [Parameter(Mandatory,ParameterSetName='Install')][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$Hash,
      [Parameter(Mandatory,ParameterSetName='Recover')][switch]$RecoverOnly,
      [ValidateRange(0,3600)][int]$WaitSeconds=60)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$paths=@((Join-Path $root '知时.exe'),(Join-Path $root 'src-tauri\target\debug\zhishi.exe'))
$area=Join-Path $root '.tools\updates'
$active=Join-Path $area 'active.json'
$lockFile=Join-Path $area 'update.lock'

function Assert-LocalPath([string]$file) {
    $node=[IO.Path]::GetFullPath($file)
    if(!$node.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)){throw '更新路径超出本项目'}
    while($node -and $node -ne $root){
        if(Test-Path -LiteralPath $node){
            $info=Get-Item -Force -LiteralPath $node
            if(($info.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $info.LinkType -eq 'HardLink'){
                throw '更新路径包含链接'
            }
        }
        $node=Split-Path $node -Parent
    }
}
foreach($file in @($active,$lockFile)){Assert-LocalPath $file}
New-Item -ItemType Directory -Path $area -Force | Out-Null
if(!('AttachmentPolicy' -as [type])){
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("73DB1241-1E85-4581-8E4F-A81E1D0F8C57"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAttachmentExecute {
 void SetClientTitle([MarshalAs(UnmanagedType.LPWStr)]string value);
 void SetClientGuid(ref Guid guid);
 void SetLocalPath([MarshalAs(UnmanagedType.LPWStr)]string value);
 void SetFileName([MarshalAs(UnmanagedType.LPWStr)]string value);
 void SetSource([MarshalAs(UnmanagedType.LPWStr)]string value);
 void SetReferrer([MarshalAs(UnmanagedType.LPWStr)]string value);
 [PreserveSig] int CheckPolicy();
}
public static class AttachmentPolicy {
 public static int Check(string path){
  var obj = Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("4125DD96-E03A-4103-8F70-E0597D803B9C")));
  try{var check=(IAttachmentExecute)obj;check.SetLocalPath(path);check.SetSource(new Uri(path).AbsoluteUri);return check.CheckPolicy();}
  finally{Marshal.FinalReleaseComObject(obj);}
 }
}
'@
}

# 界面提示仅供参考。状态文件不可写时不打断恢复或掩盖原始错误。
function Write-UpdateState([string]$result,[string]$targetVersion) {
    foreach($path in $paths){
        try{
            $state=[IO.Path]::ChangeExtension($path,'update-status')
            Assert-LocalPath $state
            [IO.File]::WriteAllText($state,"$result $targetVersion",[Text.Encoding]::ASCII)
        }catch{ Write-Warning "状态文件未写入 $state" -WarningAction Continue }
    }
}

function Get-ProgramPermissions([string]$file) {
    $value=icacls.exe $file | Out-String
    if($LASTEXITCODE -or [AttachmentPolicy]::Check($file) -ne 0){throw '启动策略或权限检查未通过'}
    return $value
}

function Copy-ProgramFile([string]$from,[string]$to) {
    # 保持目标文件原有的完整性标签，确认写入后才推进恢复记录。
    Copy-Item -LiteralPath $from -Destination $to -Force
    $handle=[IO.File]::Open($to,'Open','Write','Read')
    try{$handle.Flush($true)}finally{$handle.Dispose()}
}

function Save-UpdateJournal($record) {
    $temp=Join-Path $area ([guid]::NewGuid().ToString('N')+'.tmp')
    $bytes=[Text.Encoding]::UTF8.GetBytes(($record | ConvertTo-Json -Depth 5 -Compress))
    $stream=[IO.File]::Open($temp,'CreateNew','Write','None')
    try{
        $stream.Write($bytes,0,$bytes.Length)
        $stream.Flush($true)
    }finally{$stream.Dispose()}
    [IO.File]::Move($temp,$active,$true)
}

function Complete-UpdateJournal($record,[string]$phase) {
    $record.phase=$phase
    Save-UpdateJournal $record
    $folder=Join-Path $area $record.id
    Assert-LocalPath $folder
    [IO.File]::Move($active,(Join-Path $folder 'result.json'))
}

function Read-UpdateJournal {
    $record=Get-Content -LiteralPath $active -Raw -Encoding utf8 | ConvertFrom-Json -AsHashtable
    if($record.id -isnot [string] -or $record.id -cnotmatch '^[0-9a-f]{32}$' -or
       $record.version -isnot [string] -or $record.version -notmatch '^\d+\.\d+\.\d+$' -or
       $record.hash -isnot [string] -or $record.phase -isnot [string] -or
       $record.hash -notmatch '^[a-f0-9]{64}$' -or $record.phase -notin 'installing','restored','ok' -or
       $record.items -isnot [array] -or $record.items.Count -ne 2 -or
       $record.started -isnot [long] -or $record.started -notin 1,2){
        throw '未完成更新的记录无效，保留备份并停止更新'
    }
    foreach($entry in $record.items){
        if($entry.existed -isnot [bool] -or ($entry.existed -and
            ($entry.hash -isnot [string] -or $entry.hash -notmatch '^[a-f0-9]{64}$' -or $entry.permissions -isnot [string]))){
            throw '旧版本记录无效，停止更新'
        }
    }
    return $record
}

function Restore-Update($record,[bool]$interrupted) {
    $folder=Join-Path $area $record.id
    $errors=@()
    for($i=0; $i -lt $record.started; $i++){
        $path=$paths[$i]
        $item=$record.items[$i]
        $leaf=Split-Path $path -Leaf
        try{
            Assert-LocalPath $path
            $backup=Join-Path $folder $leaf
            Assert-LocalPath $backup
            $current=if(Test-Path -LiteralPath $path){(Get-FileHash -LiteralPath $path).Hash}
            if(!$item.existed){
                # 本次新建的程序不覆盖旧文件。只收回内容可确认的副本。
                if($current){
                    if($current -ne $record.hash){throw '新建目标已变化，保留现场'}
                    [IO.File]::Move($path,(Join-Path $folder "new-$leaf"))
                }
            }else{
                if($current -ne $item.hash){
                    if($interrupted -and $current -and $current -ne $record.hash){
                        throw '目标非已知新旧版本，已保留现场，请先人工核对'
                    }
                    if((Get-FileHash -LiteralPath $backup).Hash -ne $item.hash){throw '原备份校验失败'}
                    Copy-ProgramFile $backup $path
                    if((Get-FileHash -LiteralPath $path).Hash -ne $item.hash){throw '还原后的哈希不符'}
                }
                if((Get-ProgramPermissions $path) -ne $item.permissions){throw '还原后的权限不符'}
            }
            Write-Information "$leaf 已恢复到更新前状态" -InformationAction Continue
        }catch{
            $errors+="$leaf 恢复未完成，$($_.Exception.Message)"
        }
    }
    if($errors.Count){
        Write-UpdateState 'failed' $record.version
        throw (($errors -join ' / ')+"。备份保留在 $folder")
    }
    Complete-UpdateJournal $record 'restored'
    Write-UpdateState 'restored' $record.version
}

function Test-UpdateReady {
    $opened=@()
    try{
        foreach($path in $paths){
            if(Test-Path -LiteralPath $path){
                $opened+=[IO.File]::Open($path,'Open','ReadWrite','None')
            }
        }
        return $true
    }catch [IO.IOException]{ return $false }
    finally{foreach($stream in $opened){$stream.Dispose()}}
}

function Assert-UpdateSpace([long]$newSize) {
    # 备份 + 原位更新净增量。即使备份后两份都变小，也不预支这部分空间。
    [long]$need=32MB
    foreach($path in $paths){
        $oldSize=if(Test-Path -LiteralPath $path){(Get-Item -LiteralPath $path).Length}else{0L}
        $need+=[Math]::Max([long]$oldSize,$newSize)
    }
    $free=[IO.DriveInfo]::new([IO.Path]::GetPathRoot($root)).AvailableFreeSpace
    if($free -lt $need){throw "空间不足。更新和备份至少需要 $need 字节，当前可用 $free 字节。"}
}

$snapshot=$null
$guard=[IO.File]::Open($lockFile,'OpenOrCreate','ReadWrite','None')
try{
    # 先检查上次中断，即使新候选已丢失，也能单独运行 -RecoverOnly。
    if(Test-Path -LiteralPath $active){
        $prior=Read-UpdateJournal
        if($prior.phase -eq 'installing'){
            Restore-Update $prior $true
            if(!$RecoverOnly){throw '已恢复上次中断的更新。本次未安装新版本，请核对后重试。'}
            Write-Output '中断恢复完成。'
            return
        }
        # 上次已确认最终状态，只剩归档。绝不能回滚已完成的更新。
        Complete-UpdateJournal $prior $prior.phase
        Write-UpdateState $prior.phase $prior.version
    }
    if($RecoverOnly){Write-Output '没有需要恢复的更新。';return}

    $source=(Resolve-Path -LiteralPath $Candidate).Path
    # Cargo 可将产物硬链接至 deps。只读固定构建产物，校验独立快照后再安装。
    $cargoPath=Join-Path $root '.tools\desktop-build\debug\zhishi.exe'
    if($source -eq $cargoPath -and (Get-Item -LiteralPath $source -Force).LinkType -eq 'HardLink'){
        Assert-LocalPath (Split-Path $source)
        $copy=Join-Path $root ('.tools\candidate-'+[guid]::NewGuid().ToString('N')+'.exe')
        [IO.File]::Copy($source,$copy,$false)
        $snapshot=$copy
        $source=$snapshot
    }
    Assert-LocalPath $source
    if(!$source.StartsWith((Join-Path $root '.tools\'),[StringComparison]::OrdinalIgnoreCase) -or
       $source.StartsWith($area+'\',[StringComparison]::OrdinalIgnoreCase) -or
       (!$snapshot -and (Split-Path $source -Leaf) -ne 'zhishi.exe') -or (Get-FileHash -LiteralPath $source).Hash -ne $Hash){
        throw '候选文件路径或哈希不匹配'
    }
    $version=(Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8|ConvertFrom-Json).version
    if($version -notmatch '^\d+\.\d+\.\d+$' -or (Get-Item -LiteralPath $source).VersionInfo.FileVersion -ne $version){
        throw '候选程序版本不匹配'
    }
    foreach($path in $paths){Assert-LocalPath $path}
    New-Item -ItemType Directory -Path (Split-Path $paths[1]) -Force | Out-Null
    Assert-UpdateSpace (Get-Item -LiteralPath $source).Length
    Write-UpdateState 'pending' $version
    $deadline=[DateTime]::UtcNow.AddSeconds($WaitSeconds)
    while(!(Test-UpdateReady)){
        if([DateTime]::UtcNow -ge $deadline){
            Write-UpdateState 'busy' $version
            throw '程序仍被占用，两份程序均未改动。请关闭知时及其 MCP 助手后重试。'
        }
        Start-Sleep -Milliseconds 400
    }
    $record=@{id=[guid]::NewGuid().ToString('N');version=$version;hash=$Hash
              phase='installing';started=0;items=@();utc=[datetime]::UtcNow.ToString('o')}
    $folder=Join-Path $area $record.id
    try{
        New-Item -ItemType Directory -Path $folder | Out-Null
        foreach($path in $paths){
            Assert-LocalPath $path
            $entry=@{existed=(Test-Path -LiteralPath $path)}
            if($entry.existed){
                $entry.hash=(Get-FileHash -LiteralPath $path).Hash
                $entry.version=(Get-Item -LiteralPath $path).VersionInfo.FileVersion
                $entry.permissions=Get-ProgramPermissions $path
                $copy=Join-Path $folder (Split-Path $path -Leaf)
                Copy-ProgramFile $path $copy
                if((Get-FileHash -LiteralPath $copy).Hash -ne $entry.hash){throw '备份校验失败'}
            }
            $record.items+=$entry
        }
        if(!(Test-UpdateReady)){throw '备份后程序被重新打开，请退出后重试'}
        for($i=0; $i -lt $paths.Count; $i++){
            $path=$paths[$i]
            $entry=$record.items[$i]
            Assert-LocalPath $path
            if((Test-Path -LiteralPath $path) -ne $entry.existed -or
               ($entry.existed -and (Get-FileHash -LiteralPath $path).Hash -ne $entry.hash)){
                throw '程序已变化'
            }
            # 日志先落盘，随后才允许原位覆盖。
            $record.started=$i+1
            Save-UpdateJournal $record
            Copy-ProgramFile $source $path
            $permissions=Get-ProgramPermissions $path
            if((Get-FileHash -LiteralPath $path).Hash -ne $Hash -or
               ($entry.existed -and $entry.permissions -ne $permissions)){throw '更新校验失败'}
        }
        $record.phase='ok'
        Save-UpdateJournal $record
    }catch{
        $failure=$_
        if(Test-Path -LiteralPath $active){
            try{ Restore-Update $record $false }
            catch{ throw "更新失败，$($failure.Exception.Message)。恢复检查未完成，$($_.Exception.Message)。备份目录 $folder" }
        }else{Write-UpdateState 'failed' $version}
        throw $failure
    }
    Write-UpdateState 'ok' $version
    try{[IO.File]::Move($active,(Join-Path $folder 'result.json'))}
    catch{Write-Warning '更新已完成，下次运行时将重试归档。'}
    Write-Output "知时 $version 更新成功，两份程序哈希、权限及 Windows 启动检查通过。"
}finally{
    $guard.Dispose()
    if($snapshot){Remove-Item -LiteralPath $snapshot -ErrorAction Continue}
}
