# Select only the newly-created temporary folder in this test's own dialog.
param([Parameter(Mandatory)][string]$Root,[Parameter(Mandatory)][string]$DialogTitle,[switch]$Cancel,[switch]$Shelf)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$Root = (Resolve-Path -LiteralPath $Root).Path
$temp = [IO.Path]::GetTempPath().TrimEnd([IO.Path]::DirectorySeparatorChar)
if ((Split-Path -Parent $Root) -ne $temp -or (Split-Path -Leaf $Root) -notmatch '^zhishi-ui-[a-zA-Z0-9]{6}$') {throw "Unexpected test root"}
$exe = Join-Path $Root "zhishi-ui-test.exe"
$program = @(Get-Process -Name "zhishi-ui-test" | Where-Object { $_.Path -eq $exe })
if ($program.Count -ne 1) {throw "Expected one isolated test process"}
$ui = [Windows.Automation.AutomationElement]
$condition = [Windows.Automation.AndCondition]::new(
    [Windows.Automation.PropertyCondition]::new($ui::ProcessIdProperty, $program[0].Id),
    [Windows.Automation.PropertyCondition]::new($ui::ClassNameProperty, "#32770"),
    [Windows.Automation.PropertyCondition]::new($ui::NameProperty, $DialogTitle))
$deadline = [DateTime]::UtcNow.AddSeconds(9)
do {
    $dialog = $ui::RootElement.FindFirst([Windows.Automation.TreeScope]::Children, $condition)
    if ($dialog) {break}
    Start-Sleep -Milliseconds 100
} while ([DateTime]::UtcNow -lt $deadline)
if (!$dialog) {throw "Picker not found"}
# Address Win32 controls inside this dialog only, without global input or clipboard.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PickerControls {
    [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr owner,int id);
    private delegate bool Visit(IntPtr child,IntPtr context);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr owner, Visit visit, IntPtr context);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr child);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr child,System.Text.StringBuilder text,int capacity);
    [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr child);
    [DllImport("user32.dll")] private static extern IntPtr GetParent(IntPtr child);
    private static string ClassName(IntPtr h) {
        var b = new System.Text.StringBuilder(128);
        GetClassName(h,b,b.Capacity);
        return b.ToString();
    }
    public static IntPtr FolderEdit(IntPtr owner) {
        var found=new System.Collections.Generic.List<IntPtr>();
        var ids=new System.Collections.Generic.List<string>();
        EnumChildWindows(owner,(h,ctx)=>{
            if(IsWindowVisible(h) && ClassName(h)=="Edit"){
                var parent=GetParent(h);
                ids.Add(GetDlgCtrlID(h)+"/"+ClassName(parent)+"/"+GetDlgCtrlID(parent));
                if(ClassName(parent)=="ComboBox" || GetDlgCtrlID(h)==1152)found.Add(h);
            }
            return true;
        }, IntPtr.Zero);
        if(found.Count!=1) throw new Exception("No unique folder field "+string.Join(",",ids));
        return found[0];
    }
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, string text);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
}
'@
$window = [IntPtr]$dialog.Current.NativeWindowHandle
[uint32]$ownerId=0
[void][PickerControls]::GetWindowThreadProcessId($window,[ref]$ownerId)
if ($ownerId -ne $program[0].Id -or $program[0].HasExited) {throw "Dialog owner changed"}
$button = [PickerControls]::GetDlgItem($window,$(if ($Cancel) {2} else {1}))
if ($button -eq [IntPtr]::Zero) {throw "No dialog button"}
if (!$Cancel) {
    $field = [PickerControls]::FolderEdit($window)
    if ($field -eq [IntPtr]::Zero) {throw "No folder edit"}
    $destination = if ($Shelf) {Join-Path $Root "知时数据"} else {$Root}
    if ([PickerControls]::SendMessage($field,12,[IntPtr]::Zero,$destination) -eq [IntPtr]::Zero) {throw "Selection failed"}
}
[void][PickerControls]::SendMessage($button,245,[IntPtr]::Zero,$null)
