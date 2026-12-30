# Installs the finished app on a real Windows desktop and checks it there.
# Used by the GitHub build, for both versions. -Exe is where it installs, inside
# the user's local app data folder.
param([string]$Setup, [string]$Out, [string]$Exe)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
New-Item -ItemType Directory -Force $Out | Out-Null
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Runtime.InteropServices;
public struct R { public int L, T, Rt, B; }
public static class W {
  [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint a, uint b, ref R r, uint c);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr a, IntPtr b);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SystemParametersInfoW")] public static extern bool SetWallpaper(uint a, uint b, string f, uint c);
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
  // The top of the first visible window with this in its title.
  public static int TopOfAny(string part) {
    int top = -999;
    EnumWindows((h, l) => {
      var t = new System.Text.StringBuilder(300); GetWindowText(h, t, 300);
      if (!IsWindowVisible(h) || !t.ToString().Contains(part)) return true;
      R r; GetWindowRect(h, out r); top = r.T; return false;
    }, IntPtr.Zero);
    return top;
  }
  public static int Top() { var r = new R(); SystemParametersInfo(0x30, 0, ref r, 0); return r.T; }
}
'@
$failed = @()
function Check($name, $ok, $detail) {
  Write-Host ("{0}  {1}  ({2})" -f $(if ($ok) { 'PASS' } else { 'FAIL' }), $name, $detail)
  if (-not $ok) { $script:failed += $name }
}
function Shot($name) {
  $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $i = New-Object Drawing.Bitmap $b.Width, $b.Height
  [Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size)
  $i.Save((Join-Path $Out "$name.png"))
}
function Light($x, $y) {
  $i = New-Object Drawing.Bitmap 1, 1
  [Drawing.Graphics]::FromImage($i).CopyFromScreen($x, $y, 0, 0, $i.Size)
  $i.GetPixel(0, 0).GetBrightness()
}
function Colour($x, $y) {
  $i = New-Object Drawing.Bitmap 1, 1
  [Drawing.Graphics]::FromImage($i).CopyFromScreen($x, $y, 0, 0, $i.Size)
  $i.GetPixel(0, 0)
}
function Quit { Start-Process $exe -ArgumentList '--quit' -Wait }

# Seconds until something is true, or -1 if it never happens.
function Until([scriptblock]$ready, $limit = 6) {
  $t = [Diagnostics.Stopwatch]::StartNew()
  while (-not (& $ready)) { if ($t.Elapsed.TotalSeconds -gt $limit) { return -1 }; Start-Sleep -Milliseconds 15 }
  [math]::Round($t.Elapsed.TotalSeconds, 2)
}

# A wallpaper that is reddish on the left and bluish on the right, to see it through the glass.
$wall = Join-Path $env:TEMP 'wall.bmp'
$size = [Windows.Forms.Screen]::PrimaryScreen.Bounds
$i = New-Object Drawing.Bitmap $size.Width, $size.Height
$g = [Drawing.Graphics]::FromImage($i)
$g.Clear([Drawing.Color]::FromArgb(210, 120, 120))
$g.FillRectangle((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(120, 120, 210))), [int]($size.Width / 2), 0, $size.Width, $size.Height)
$i.Save($wall, [Drawing.Imaging.ImageFormat]::Bmp)
[W]::SetWallpaper(20, 0, $wall, 3) | Out-Null
Start-Sleep 2

$before = [W]::Top()
Start-Process $Setup -ArgumentList '/S' -Wait
$exe = Join-Path $env:LOCALAPPDATA $Exe
$name = [IO.Path]::GetFileNameWithoutExtension($exe)
Check 'installs without admin rights' (Test-Path $exe) $exe
[W]::SetCursorPos(5, 700) | Out-Null
$t = [Diagnostics.Stopwatch]::StartNew()
$app = Start-Process $exe -PassThru
# Nothing else happens on the desktop meanwhile, so the app must manage alone.
while ([W]::Top() -eq $before -and $t.Elapsed.TotalSeconds -lt 30) { Start-Sleep -Milliseconds 50 }
$took = [math]::Round($t.Elapsed.TotalSeconds, 1)
Start-Sleep 3
$island = [W]::FindWindow([NullString]::Value, 'Dynamic Island')
Check 'island is visible' ([W]::IsWindowVisible($island)) $island
$top = [W]::Top()
Check 'strip is reserved' ($top -ge $before + 36) "work area starts at $top, was $before, after $took s on the very first start"

$form = "Add-Type -AssemblyName System.Windows.Forms; `$f = New-Object Windows.Forms.Form; `$f.Text = '{0}'; {1}; [Windows.Forms.Application]::Run(`$f)"
$max = Start-Process pwsh -PassThru -ArgumentList '-NoProfile', '-Command', ($form -f 'MaxTest', '$f.WindowState = ''Maximized''')
Start-Sleep 5
$r = New-Object R
$h = [W]::FindWindow([NullString]::Value, 'MaxTest')
[W]::GetWindowRect($h, [ref]$r) | Out-Null
Check 'maximized window starts below the island' ($h -ne 0 -and $r.T -ge $top - 12) "window top is $($r.T)"
Shot 'windows-1-resting'
$mid = [int]([Windows.Forms.Screen]::PrimaryScreen.Bounds.Width / 2)
$float = Start-Process pwsh -PassThru -ArgumentList '-NoProfile', '-Command', ($form -f 'FloatTest', "`$f.StartPosition = 'Manual'; `$f.Bounds = New-Object Drawing.Rectangle $($mid - 200), 90, 400, 200")
Start-Sleep 4
function TopOf($title) { $q = New-Object R; [W]::GetWindowRect([W]::FindWindow([NullString]::Value, $title), [ref]$q) | Out-Null; $q.T }
$floatTop = TopOf 'FloatTest'; $maxTop = TopOf 'MaxTest'
# A real browser, because its tabs are what must not be covered.
Start-Process msedge -ArgumentList '--start-maximized', '--no-first-run', '--disable-features=msEdgeStartupBoost', 'about:blank'
function EdgeTop { [W]::TopOfAny('about:blank') }
Until { (EdgeTop) -gt -900 } 20 | Out-Null
Start-Sleep 4
$edgeTop = EdgeTop
Set-Clipboard 'Copied from another Windows app'
Start-Sleep -Milliseconds 900
Shot 'windows-2-copied'
# These copies happen in two steps, and fail if the island grabs the clipboard in between.
$bad = 0
foreach ($i in 1..15) {
  try { [Windows.Forms.Clipboard]::SetText("Two-step copy $i") } catch { $bad++ }
  Start-Sleep -Milliseconds 150
}
Check 'never breaks copying in other apps' ($bad -eq 0) "$bad of 15 copies failed"
Set-Clipboard 'Copied from another Windows app'
Start-Sleep 1
[W]::SetCursorPos($mid - 4, $before + 20) | Out-Null; Start-Sleep -Milliseconds 100
[W]::SetCursorPos($mid, $before + 20) | Out-Null
# Follow the normal window on its way down: many small steps look smooth.
$h = [W]::FindWindow([NullString]::Value, 'FloatTest'); $steps = @(); $t = [Diagnostics.Stopwatch]::StartNew()
while ($t.Elapsed.TotalSeconds -lt 1) { [W]::GetWindowRect($h, [ref]$r) | Out-Null; if ($steps[-1] -ne $r.T) { $steps += $r.T } }
$opened = Until { (Light $mid 218) -lt 0.54 }
$aside = Until { (TopOf 'FloatTest') -ge 236 -and (TopOf 'MaxTest') -ge 236 }
Start-Sleep -Milliseconds 700
Shot 'windows-3-open'
Check 'pointing at it opens it' ($opened -ge 0 -and $opened -lt 1.5) "within $($opened + 1) s"
Check 'windows glide, not jump' ($steps.Count -ge 9) "places on the way: $($steps -join ' ')"
$a = Colour ($mid - 150) ($before + 242); $b = Colour ($mid + 150) ($before + 242)
Check 'the wallpaper shows through the glass' ($a.R -gt $a.B + 8 -and $b.B -gt $b.R + 8) "left $($a.R),$($a.G),$($a.B), right $($b.R),$($b.G),$($b.B)"
[W]::SetCursorPos($mid - 60, 69) | Out-Null; Start-Sleep -Milliseconds 300
[W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep 1
Shot 'windows-4-timer'
Check 'windows move aside when it opens' ($aside -ge 0 -and $aside -lt 2 -and (TopOf 'FloatTest') -ge 236 -and (TopOf 'MaxTest') -ge 236) "after $aside s, normal window at $(TopOf 'FloatTest'), was $floatTop; maximized at $(TopOf 'MaxTest'), was $maxTop"
Check 'a browser moves aside too' ((EdgeTop) -ge 236) "top at $(EdgeTop), was $edgeTop"
Check 'the desktop and its icons stay still' ([W]::Top() -eq $top) "work area starts at $([W]::Top())"
[W]::SetCursorPos(5, 700) | Out-Null
Start-Sleep 2
Check 'the browser returns' ((EdgeTop) -eq $edgeTop) "top at $(EdgeTop)"
Get-Process msedge -ErrorAction SilentlyContinue | Stop-Process -Force
Check 'windows return to their places' ($floatTop -eq (TopOf 'FloatTest') -and $maxTop -eq (TopOf 'MaxTest')) "normal window at $(TopOf 'FloatTest'), maximized at $(TopOf 'MaxTest')"
Stop-Process -Id $float.Id
Start-Sleep 1
Check 'moving away closes it' ((Light $mid 218) -gt 0.54) "brightness $(Light $mid 218)"

$full = Start-Process pwsh -PassThru -ArgumentList '-NoProfile', '-Command', ($form -f 'FullTest', '$f.FormBorderStyle = ''None''; $f.WindowState = ''Maximized''; $f.Add_Shown({ $f.Bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $f.Activate() })')
Start-Sleep 5
[W]::SetForegroundWindow([W]::FindWindow([NullString]::Value, 'FullTest')) | Out-Null
Start-Sleep 1
Check 'hides for full-screen apps' (-not [W]::IsWindowVisible($island)) 'full-screen window open'
Shot 'windows-5-fullscreen'
Stop-Process -Id $full.Id
Start-Sleep 2
Check 'comes back afterwards' ([W]::IsWindowVisible($island)) 'full-screen window closed'
Stop-Process -Id $max.Id

# A window that reaches under the island, like a browser with its tabs at the very top.
$under = Start-Process pwsh -PassThru -ArgumentList '-NoProfile', '-Command', ($form -f 'UnderTest', "`$f.BackColor = 'White'; `$f.FormBorderStyle = 'Sizable'; `$f.StartPosition = 'Manual'; `$f.Bounds = New-Object Drawing.Rectangle $($mid - 300), 0, 600, 400")
Start-Sleep 5
$tab = Light ($mid - 45) ($before + 33)
Shot 'windows-6-tabs'
Check 'slides away so tabs under it can be seen' ($tab -gt 0.7) "brightness where the island was: $tab"
[W]::SetCursorPos($mid, $before + 2) | Out-Null
$opened = Until { (TopOf 'UnderTest') -ge 236 } 3
Check 'the notch still opens it, and the window moves aside' ($opened -ge 0) "after $opened s"
[W]::SetCursorPos(5, 700) | Out-Null
Start-Sleep 2
Stop-Process -Id $under.Id
Start-Sleep 1

function Family { # the app and the helper programs it started
  $all = Get-CimInstance Win32_Process
  $ids = @(Get-Process $name -ErrorAction SilentlyContinue).Id
  do {
    $count = $ids.Count
    $ids = @($ids) + @($all | Where-Object { $_.ParentProcessId -in $ids -and $_.ProcessId -notin $ids } | ForEach-Object ProcessId)
  } while ($ids.Count -gt $count)
  $ids
}
function Memory { $ids = Family; [math]::Round((Get-CimInstance Win32_PerfRawData_PerfProc_Process | Where-Object IDProcess -in $ids | Measure-Object WorkingSetPrivate -Sum).Sum / 1MB, 1) }
function Click($x, $y) { [W]::SetCursorPos($x, $y) | Out-Null; Start-Sleep -Milliseconds 300; [W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 700 }
$high = Memory
[W]::SetCursorPos($mid, $before + 20) | Out-Null
Start-Sleep 1
Click ($mid - 57) ($before + 36)
Shot 'windows-7-settings'
# When windows stay where they are, the glass shows the window behind it.
Click ($mid + 187) ($before + 177)
[W]::SetCursorPos(5, 700) | Out-Null
$green = Start-Process pwsh -PassThru -ArgumentList '-NoProfile', '-Command', ($form -f 'GreenTest', "`$f.BackColor = 'LimeGreen'; `$f.StartPosition = 'Manual'; `$f.Bounds = New-Object Drawing.Rectangle $($mid - 400), 0, 800, 500")
Start-Sleep 5
[W]::SetCursorPos($mid, $before + 2) | Out-Null
Start-Sleep 2
Shot 'windows-7-glass'
$c = Colour ($mid - 150) ($before + 242)
Check 'the glass shows the window behind it' ((TopOf 'GreenTest') -lt 100 -and $c.G -gt $c.R + 30 -and $c.G -gt $c.B + 30) "colour $($c.R),$($c.G),$($c.B), window top at $(TopOf 'GreenTest')"
Stop-Process -Id $green.Id
[W]::SetCursorPos(5, 700) | Out-Null
Start-Sleep 2
[W]::SetCursorPos($mid, $before + 20) | Out-Null
Start-Sleep 1
Click ($mid - 57) ($before + 36)
Click ($mid + 187) ($before + 177)
# "Hide at the top until I point there" leaves the small notch, and gives the strip back.
Click ($mid + 187) ($before + 212)
[W]::SetCursorPos(5, 700) | Out-Null
Start-Sleep 2
Shot 'windows-8-notch'
Check 'hides at the top as a small notch' ((Light ($mid + 20) ($before + 4)) -lt 0.1 -and (Light $mid ($before + 20)) -gt 0.5 -and [W]::Top() -eq $before) "brightness $(Light ($mid + 20) ($before + 4)) and below it $(Light $mid ($before + 20)), work area starts at $([W]::Top())"
[W]::SetCursorPos($mid, $before + 3) | Out-Null
$opened = Until { (Light $mid 218) -lt 0.54 }
Check 'pointing at the notch opens it' ($opened -ge 0) "after $opened s"
Start-Sleep 1
Click ($mid - 57) ($before + 36)
Click ($mid + 187) ($before + 212)
Check 'turning it off brings the pill back' ([W]::Top() -ge $before + 36) "work area starts at $([W]::Top())"
Click ($mid + 100) ($before + 71)
Shot 'windows-8-low-end'
Check 'low-end mode is plain black' ((Light ($mid - 150) ($before + 242)) -lt 0.08) "brightness $(Light ($mid - 150) ($before + 242))"
[W]::SetCursorPos(5, 700) | Out-Null
Start-Sleep 10
Write-Host "INFO  memory: high-end $high MB, low-end $(Memory) MB"

$all = Get-CimInstance Win32_Process
$procs = @(Get-Process $name).Id
do { # include the helper programs it started
  $count = $procs.Count
  $procs = @($procs) + @($all | Where-Object { $_.ParentProcessId -in $procs -and $_.ProcessId -notin $procs } | ForEach-Object ProcessId)
} while ($procs.Count -gt $count)
$net = @(Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -in $procs })
Check 'no network connections' ($net.Count -eq 0) "$($net.Count) found"
# Closing it the way the taskbar does leaves the notch, and starting it again brings the pill back.
[W]::PostMessage($island, 0x112, 0xF060, 0) | Out-Null
Start-Sleep 2
Shot 'windows-9-closed'
Check 'closing leaves the notch, working in the background' (-not $app.HasExited -and [W]::Top() -eq $before -and (Light ($mid + 20) ($before + 4)) -lt 0.1 -and (Light $mid ($before + 20)) -gt 0.5) "running: $(-not $app.HasExited), work area starts at $([W]::Top()), brightness $(Light ($mid + 20) ($before + 4)) and below it $(Light $mid ($before + 20))"
[W]::SetCursorPos($mid, $before + 3) | Out-Null
$opened = Until { (Light ($mid - 150) 233) -lt 0.2 }
Check 'the notch opens it after closing' ($opened -ge 0) "after $opened s"
[W]::SetCursorPos(5, 700) | Out-Null
Start-Sleep 2
$full = Start-Process pwsh -PassThru -ArgumentList '-NoProfile', '-Command', ($form -f 'FullTest', '$f.FormBorderStyle = ''None''; $f.WindowState = ''Maximized''; $f.Add_Shown({ $f.Bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $f.Activate() })')
Start-Sleep 5
$covered = [W]::FindWindow([NullString]::Value, 'FullTest')
[W]::SetForegroundWindow($covered) | Out-Null
$gone = Until { -not [W]::IsWindowVisible($island) } 3
Check 'the notch hides for full-screen apps too' ($gone -ge 0) "after $gone s"
Stop-Process -Id $full.Id
$back = Until { [W]::IsWindowVisible($island) } 4
Check 'the notch comes back afterwards' ($back -ge 0) "after $back s"
$style = [W]::GetWindowLong($island, -20)
Check 'it has no button on the taskbar' (($style -band 0x80) -and -not ($style -band 0x40000)) ('style {0:x}' -f $style)
Start-Process $exe
$back = Until { [W]::Top() -ge $before + 36 }
Check 'starting it again brings it back' ($back -ge 0 -and -not $app.HasExited) "after $back s"
Start-Sleep 2
$main = Get-Process -Id $app.Id
Quit
$t = [Diagnostics.Stopwatch]::StartNew()
while ((Get-Process $name -ErrorAction SilentlyContinue) -and $t.Elapsed.TotalSeconds -lt 3) { Start-Sleep -Milliseconds 20 }
$left = @(Get-Process $name -ErrorAction SilentlyContinue)
if ($left) {
  Write-Host "Main process gone: $($main.HasExited). Window still there: $([W]::IsWindow($island)). Still running:"
  Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -in $left.Id } | ForEach-Object { Write-Host "  $($_.ProcessId) $($_.CommandLine)" }
  foreach ($p in $left) { Write-Host "  $($p.Id) window '$($p.MainWindowTitle)', threads: $(($p.Threads | Group-Object WaitReason | ForEach-Object { "$($_.Name) $($_.Count)" }) -join ', '), CPU $($p.TotalProcessorTime.TotalSeconds)" }
  Shot 'windows-6-stuck'
  while ((Get-Process $name -ErrorAction SilentlyContinue) -and $t.Elapsed.TotalSeconds -lt 20) { Start-Sleep -Milliseconds 100 }
}
$quit = [math]::Round($t.Elapsed.TotalSeconds, 2)
Start-Sleep -Milliseconds 300
Check 'quits and gives the strip back' ($quit -lt 3 -and [W]::Top() -eq $before) "gone after $quit s, work area starts at $([W]::Top())"
# Removing it while it runs.
Start-Process $exe
Until { [W]::Top() -ge $before + 36 } 20 | Out-Null
Start-Sleep 2
$remove = Get-ChildItem (Split-Path $exe) -Filter '*ninstall*.exe' | Select-Object -First 1
Start-Process $remove.FullName -ArgumentList '/S' -Wait
$gone = Until { -not (Test-Path $exe) -and -not (Get-Process $name -ErrorAction SilentlyContinue) } 20
Start-Sleep 1
Check 'uninstalls cleanly while running' ($gone -ge 0 -and [W]::Top() -eq $before) "after $gone s, work area starts at $([W]::Top())"
if ($failed) { throw "Failed: $($failed -join ', ')" }
