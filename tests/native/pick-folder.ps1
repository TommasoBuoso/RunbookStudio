param([int]$AppProcess, [string]$Folder)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class OwnedPicker {
    public delegate bool Visit(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hwnd, Visit visit, IntPtr data);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hwnd, StringBuilder name, int length);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageW")] public static extern IntPtr SetText(IntPtr hwnd, uint message, IntPtr wparam, string text);
    [DllImport("user32.dll", EntryPoint="SendMessageW")] public static extern IntPtr Send(IntPtr hwnd, uint message, IntPtr wparam, IntPtr lparam);
    [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr hwnd, int id);
    public static IntPtr Edit(IntPtr dialog) {
        IntPtr result = IntPtr.Zero;
        EnumChildWindows(dialog, (hwnd, data) => {
            var name = new StringBuilder(256); GetClassName(hwnd, name, name.Capacity);
            if (name.ToString() == "Edit") result = hwnd;
            return true;
        }, IntPtr.Zero);
        return result;
    }
}
'@
$condition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $AppProcess)
$windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $condition)
foreach ($window in $windows) {
    $hwnd = [IntPtr]$window.Current.NativeWindowHandle
    $edit = [OwnedPicker]::Edit($hwnd)
    $ok = [OwnedPicker]::GetDlgItem($hwnd, 1)
    if ($edit -eq [IntPtr]::Zero -or $ok -eq [IntPtr]::Zero) { continue }
    [OwnedPicker]::SetText($edit, 0x000c, [IntPtr]::Zero, $Folder) | Out-Null
    [OwnedPicker]::Send($ok, 0x00f5, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    [Console]::WriteLine('PICKED_OWN_TEMP_ARCHIVE')
    exit 0
}
throw 'Owned native folder picker not ready or editable field missing'
