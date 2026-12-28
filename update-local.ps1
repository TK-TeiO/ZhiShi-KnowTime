# 本机开发版更新。只处理本项目的两份程序，不强制退出正在使用的进程。
param([Parameter(Mandatory)][string]$Candidate,
      [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$Hash,
      [ValidateRange(0,3600)][int]$WaitSeconds=60)
$ErrorActionPreference='Stop'
$source=(Resolve-Path -LiteralPath $Candidate).Path
$root=$PSScriptRoot
if (!$source.StartsWith((Join-Path $root '.tools\'),[StringComparison]::OrdinalIgnoreCase) -or
    (Split-Path $source -Leaf) -ne 'zhishi.exe' -or (Get-FileHash -LiteralPath $source).Hash -ne $Hash) {
    throw '候选文件路径或哈希不匹配'
}
$version=(Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8|ConvertFrom-Json).version
if($version -notmatch '^\d+\.\d+\.\d+$' -or (Get-Item -LiteralPath $source).VersionInfo.FileVersion -ne $version){
    throw '候选程序版本不匹配'
}
$primary=Join-Path $root '知时.exe'
$debug=Join-Path $root 'src-tauri\target\debug\zhishi.exe'
$paths=@($primary,$debug)
$area=Join-Path $root '.tools\updates'
New-Item -ItemType Directory -Path $area,(Split-Path $debug) -Force|Out-Null
foreach($path in $paths){
    $node=$path
    while($node -and $node -ne $root){
        if((Test-Path -LiteralPath $node) -and ((Get-Item -LiteralPath $node).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw '程序路径包含链接'}
        $node=Split-Path $node -Parent
    }
}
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
function Write-UpdateState([string]$result){
    foreach($path in $paths){
        $state=[IO.Path]::ChangeExtension($path,'update-status')
        if((Test-Path -LiteralPath $state) -and ((Get-Item -LiteralPath $state).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw '状态路径无效'}
        [IO.File]::WriteAllText($state,"$result $version",[Text.Encoding]::ASCII)
    }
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
$guard=[IO.File]::Open((Join-Path $area 'update.lock'),'OpenOrCreate','ReadWrite','None')
$backup=@{};$acl=@{};$old=@{};$changed=@()
try{
    Write-UpdateState 'pending'
    $deadline=[DateTime]::UtcNow.AddSeconds($WaitSeconds)
    while(!(Test-UpdateReady)){
        if([DateTime]::UtcNow -ge $deadline){
            Write-UpdateState 'busy'
            throw '程序仍被占用，两份程序均未改动。请关闭知时及其 MCP 助手后重试。'
        }
        Start-Sleep -Milliseconds 400
    }
    $folder=Join-Path $area ([Guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Path $folder|Out-Null
    foreach($path in $paths){
        if(!(Test-Path -LiteralPath $path)){continue}
        $old[$path]=(Get-FileHash -LiteralPath $path).Hash
        $acl[$path]=icacls.exe $path|Out-String
        if($LASTEXITCODE -or [AttachmentPolicy]::Check($path) -ne 0){throw '启动策略或权限检查未通过'}
        $backup[$path]=Join-Path $folder (Split-Path $path -Leaf)
        Copy-Item -LiteralPath $path -Destination $backup[$path]
        if((Get-FileHash -LiteralPath $backup[$path]).Hash -ne $old[$path]){throw '备份校验失败'}
    }
    if(!(Test-UpdateReady)){throw '备份后程序被重新打开，请退出后重试'}
    foreach($path in $paths){
        if($old.ContainsKey($path) -and (Get-FileHash -LiteralPath $path).Hash -ne $old[$path]){throw '程序已变化'}
        $changed+=$path
        Copy-Item -LiteralPath $source -Destination $path -Force
        if((Get-FileHash -LiteralPath $path).Hash -ne $Hash -or
            ($acl.ContainsKey($path) -and $acl[$path] -ne (icacls.exe $path|Out-String)) -or
            [AttachmentPolicy]::Check($path) -ne 0){throw '更新校验失败'}
    }
    Write-UpdateState 'ok'
    Write-Output "知时 $version 更新成功，两份程序哈希、权限及 Windows 启动检查通过。"
}catch{
    $failure=$_
    if($failure.Exception.Message -notlike '程序仍被占用*'){
        Write-UpdateState 'failed'
        $restored=$changed.Count -gt 0
        foreach($path in $changed){
            if(!$backup.ContainsKey($path)){$restored=$false;continue}
            try{
                if((Get-FileHash -LiteralPath $path).Hash -ne $old[$path]){
                    Copy-Item -LiteralPath $backup[$path] -Destination $path -Force
                    if((Get-FileHash -LiteralPath $path).Hash -ne $old[$path]){$restored=$false}
                }
            }catch{$restored=$false}
        }
        if($restored){Write-UpdateState 'restored'}
    }
    throw $failure
}finally{$guard.Dispose()}
