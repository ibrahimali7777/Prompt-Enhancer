# Opens and quits an installed app many times, and explains any time it is slow to go.
param([string]$Setup, [string]$Exe, [int]$Times = 20)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Q {
  public delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr w, P p, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr a, IntPtr b);
  static string Name(IntPtr h) { var t = new StringBuilder(2000); var c = new StringBuilder(200); GetWindowText(h, t, 2000); GetClassName(h, c, 200); uint p; GetWindowThreadProcessId(h, out p); return p + " [" + c + "] visible=" + IsWindowVisible(h) + " " + t; }
  public static List<string> List(uint[] pids) { var o = new List<string>(); EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (Array.IndexOf(pids, p) >= 0) { o.Add(Name(h)); EnumChildWindows(h, (c, m) => { o.Add("   " + Name(c)); return true; }, IntPtr.Zero); } return true; }, IntPtr.Zero); return o; }
}
'@
Start-Process (Resolve-Path $Setup) -ArgumentList '/S' -Wait
$path = Join-Path $env:LOCALAPPDATA $Exe
$name = [IO.Path]::GetFileNameWithoutExtension($path)
$slow = 0; $times_ms = @()
foreach ($i in 1..$Times) {
  $out = Join-Path $env:TEMP "quit-$i.txt"
  $p = Start-Process $path -PassThru -RedirectStandardError $out
  $t = [Diagnostics.Stopwatch]::StartNew()
  do { Start-Sleep -Milliseconds 50; $h = [Q]::FindWindow([NullString]::Value, 'Dynamic Island') } while ($h -eq 0 -and $t.Elapsed.TotalSeconds -lt 30)
  Start-Sleep -Milliseconds (1000 + (Get-Random -Maximum 300))
  if ($i % 2) { [Windows.Forms.Clipboard]::SetText("quit $i"); Start-Sleep -Milliseconds (Get-Random -Maximum 300) }
  $t.Restart()
  Start-Process $path -ArgumentList '--quit' -Wait
  $asked = $t.Elapsed.TotalSeconds
  $gone = $p.WaitForExit(3000)
  while ((Get-Process $name -ErrorAction SilentlyContinue) -and $t.Elapsed.TotalSeconds -lt $asked + 3) { Start-Sleep -Milliseconds 20 }
  $left = @(Get-Process $name -ErrorAction SilentlyContinue)
  if ($gone -and $left.Count -eq 0 -and $asked -lt 10) { $times_ms += [int]$t.Elapsed.TotalMilliseconds; continue }
  $slow++
  Write-Host "SLOW on try $i. Main process gone: $gone, exit code: $(if ($gone) { $p.ExitCode }). Still running:"
  $left | ForEach-Object { Write-Host "  $($_.Id) $((Get-CimInstance Win32_Process -Filter "ProcessId=$($_.Id)").CommandLine)" }
  [Q]::List([uint32[]]@($left.Id)) | ForEach-Object { Write-Host "  $_" }
  Get-Process WerFault -ErrorAction SilentlyContinue | ForEach-Object { Write-Host '  WerFault is running: the app crashed' }
  Get-Content $out -ErrorAction SilentlyContinue | Select-Object -Last 10 | ForEach-Object { Write-Host "  log: $_" }
  $t2 = [Diagnostics.Stopwatch]::StartNew()
  while ((Get-Process $name -ErrorAction SilentlyContinue) -and $t2.Elapsed.TotalSeconds -lt 10) { Start-Sleep -Milliseconds 100 }
  Write-Host "  all gone after $([math]::Round($t.Elapsed.TotalSeconds, 1)) s: $(-not (Get-Process $name -ErrorAction SilentlyContinue))"
  $left | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep 1
}
Write-Host "Normal quits, ms: $times_ms"
Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = 'Application Error' } -MaxEvents 3 -ErrorAction SilentlyContinue | Where-Object Message -match $name | ForEach-Object { Write-Host "CRASH: $($_.Message)" }
if ($slow) { throw "$slow of $Times quits were slow" }
Write-Host "PASS  quit cleanly $Times times"
