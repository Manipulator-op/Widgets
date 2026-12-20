$code = @"
using System;
using System.Runtime.InteropServices;
public class WinZ {
    [DllImport("user32.dll")]
    public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    public static void SendBottom(long handle) {
        // HWND_BOTTOM = 1, SWP_NOSIZE|SWP_NOMOVE|SWP_NOACTIVATE = 0x0013
        SetWindowPos(new IntPtr(handle), new IntPtr(1), 0, 0, 0, 0, 0x0013);
    }
}
"@
Add-Type -TypeDefinition $code -ErrorAction SilentlyContinue

while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $h = [long]$line.Trim()
    if ($h -gt 0) { [WinZ]::SendBottom($h) }
  } catch {}
}