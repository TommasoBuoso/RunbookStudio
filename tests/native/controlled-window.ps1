param([switch]$CheckSurface)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public class NativeDpi {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr window, out Rect rectangle);
  [DllImport("user32.dll")] public static extern System.IntPtr GetDC(System.IntPtr window);
  [DllImport("user32.dll")] public static extern int ReleaseDC(System.IntPtr window, System.IntPtr dc);
  [DllImport("gdi32.dll")] public static extern uint GetPixel(System.IntPtr dc, int x, int y);
}
'@
[NativeDpi]::SetProcessDPIAware() | Out-Null
if ($CheckSurface) {
  $dc = [NativeDpi]::GetDC([IntPtr]::Zero)
  try { $green = [NativeDpi]::GetPixel($dc, 210, 360) -eq 0x00FF00 }
  finally { [NativeDpi]::ReleaseDC([IntPtr]::Zero, $dc) | Out-Null }
  if (-not $green) { throw 'Owned test surface is not visible green at the safe ROI' }
  [Console]::WriteLine('OWN_SURFACE_GREEN')
  exit 0
}
$form = New-Object System.Windows.Forms.Form
$form.Text = 'Runbook validation OWN opaque surface'
$form.FormBorderStyle = 'None'
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point(100,100)
$form.Size = New-Object System.Drawing.Size(600,500)
$form.AutoScaleMode = 'None'
$form.BackColor = [System.Drawing.Color]::FromArgb(0,255,0)
$form.TopMost = $true
$form.Add_Shown({
  $rectangle = New-Object NativeDpi+Rect
  if (-not [NativeDpi]::GetWindowRect($form.Handle, [ref]$rectangle)) { throw 'Cannot verify owned physical window bounds' }
  [Console]::WriteLine("OWN_WINDOW_READY $($rectangle.Left) $($rectangle.Top) $($rectangle.Right) $($rectangle.Bottom)")
})
[System.Windows.Forms.Application]::Run($form)
