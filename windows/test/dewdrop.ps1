# The whole of Dewdrop on a real Windows desktop, with a pretend Claude Code that answers at
# once: type a rough wish, see it pasted, and see what "Enter" and "Cancel" do.
param([string]$Setup, [string]$Out, [string]$Exe)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force $Out | Out-Null
$Out = (Resolve-Path $Out).Path
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class W {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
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
function Until([scriptblock]$ready, $limit = 8) {
  $t = [Diagnostics.Stopwatch]::StartNew()
  while (-not (& $ready)) { if ($t.Elapsed.TotalSeconds -gt $limit) { return $false }; Start-Sleep -Milliseconds 50 }
  $true
}
function Click($x, $y) {
  [W]::SetCursorPos($x, $y) | Out-Null; Start-Sleep -Milliseconds 400
  [W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 400
}

# The pretend program. It repeats the wish, so the test can see that it arrived.
$bin = Join-Path $env:USERPROFILE '.local\bin'
New-Item -ItemType Directory -Force $bin | Out-Null
$fake = Join-Path $env:TEMP 'fake.cs'
@'
using System; using System.IO; using System.Text;
class P { static void Main() {
  string asked = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)).ReadToEnd();
  int from = asked.IndexOf("<typed>") + 8; string wish = asked.Substring(from, asked.IndexOf("\n</typed>") - from).Trim();
  string said = "{\\\"heard\\\":\\\"x\\\",\\\"target\\\":\\\"here\\\",\\\"action\\\":\\\"prompt\\\",\\\"prompt\\\":\\\"Better: " + wish + "\\\\nSecond line\\\"}";
  Console.WriteLine("{\"type\":\"stream_event\",\"event\":{\"delta\":{\"type\":\"text_delta\",\"text\":\"" + said + "\"}},\"parent_tool_use_id\":null}");
  Console.WriteLine("{\"type\":\"result\",\"is_error\":false,\"session_id\":\"one\"}");
} }
'@ | Set-Content $fake
powershell -NoProfile -Command "Add-Type -Path '$fake' -OutputType ConsoleApplication -OutputAssembly '$bin\claude.exe'"
if (-not (Test-Path "$bin\claude.exe")) { throw 'no pretend program' }

Start-Process (Resolve-Path $Setup) -ArgumentList '/S' -Wait
$exe = Join-Path $env:LOCALAPPDATA $Exe
[W]::SetCursorPos(5, 700) | Out-Null
Start-Process $exe
Until { [W]::FindWindow([NullString]::Value, 'Dewdrop Island') -ne 0 } 30 | Out-Null
Start-Sleep 5

# A window like a chat: Enter sends, and what was sent is written to a file.
$log = Join-Path $env:TEMP 'chat.txt'; $draft = Join-Path $env:TEMP 'draft.txt'
$chat = Join-Path $env:TEMP 'chat.ps1'
@"
Add-Type -AssemblyName System.Windows.Forms
`$f = New-Object Windows.Forms.Form; `$f.Text = 'Pretend chat'; `$f.StartPosition = 'Manual'; `$f.Bounds = New-Object Drawing.Rectangle 200, 330, 600, 300
`$b = New-Object Windows.Forms.TextBox; `$b.Multiline = `$true; `$b.Dock = 'Fill'; `$b.Font = New-Object Drawing.Font 'Segoe UI', 14; `$f.Controls.Add(`$b)
`$b.Add_TextChanged({ if (`$b.Text) { `$f.Text = '*Pretend chat' }; [IO.File]::WriteAllText('$draft', `$b.Text) })
`$b.Add_KeyDown({ if (`$_.KeyCode -eq 'Return') { `$_.SuppressKeyPress = `$true; [IO.File]::AppendAllText('$log', '[' + `$b.Text + ']'); `$b.Text = '' } })
[Windows.Forms.Application]::Run(`$f)
"@ | Set-Content $chat
function OpenChat {
  Remove-Item $draft, $log -ErrorAction SilentlyContinue
  Start-Process pwsh -PassThru -ArgumentList '-NoProfile', '-File', $chat
  Until { [W]::FindWindow([NullString]::Value, 'Pretend chat') -ne 0 } 20 | Out-Null
  Start-Sleep 2
}
$form = OpenChat
function Draft { if (Test-Path $draft) { [IO.File]::ReadAllText($draft) } else { '' } }
function Sent { if (Test-Path $log) { [IO.File]::ReadAllText($log) } else { '' } }
$mid = [int]([Windows.Forms.Screen]::PrimaryScreen.Bounds.Width / 2)
# In the chat, then up to the island, its Dewdrop page, and type.
function Wish($text) {
  Click 500 500
  [W]::SetCursorPos($mid - 4, 20) | Out-Null; Start-Sleep -Milliseconds 100
  [W]::SetCursorPos($mid, 24) | Out-Null; Start-Sleep 2
  Click ($mid - 174) 36
  Click $mid 90
  # As typing does; the words go to whatever is in front.
  [Windows.Forms.SendKeys]::SendWait($text)
  Start-Sleep -Milliseconds 300
}

Set-Clipboard 'My own copy'
Wish 'gym plan'
Shot 'dewdrop-1-typed'
[Windows.Forms.SendKeys]::SendWait('{ENTER}')
$pasted = Until { (Draft) -eq "Better: gym plan`r`nSecond line" -or (Draft) -eq "Better: gym plan`nSecond line" } 12
Start-Sleep 2
Shot 'dewdrop-2-question'
Check 'the better prompt is pasted into the window that was in front' $pasted "draft: $(Draft)"
Check 'nothing is sent before the yes' ((Sent) -eq '') "sent: $(Sent)"
Check 'the clipboard is given back' ((Get-Clipboard -Raw).Trim() -eq 'My own copy') "clipboard: $(Get-Clipboard -Raw)"
Click ($mid + 165) 168
$sent = Until { (Sent) -like '*Better: gym plan*' }
Check 'yes presses Enter there' $sent "sent: $(Sent)"
Start-Sleep 2

Remove-Item $log -ErrorAction SilentlyContinue
Wish 'black holes'
[Windows.Forms.SendKeys]::SendWait('{ENTER}')
$pasted = Until { (Draft) -like 'Better: black holes*' } 12
Start-Sleep 2
Click ($mid + 92) 168
$back = Until { (Draft) -eq '' }
Shot 'dewdrop-3-cancelled'
Check 'cancel takes it back and sends nothing' ($pasted -and $back -and (Sent) -eq '') "pasted: $pasted, draft: $(Draft), sent: $(Sent)"

# Another window in front is never sent Enter by mistake.
Start-Sleep 2
Wish 'third'
[Windows.Forms.SendKeys]::SendWait('{ENTER}')
$pasted = Until { (Draft) -like 'Better: third*' } 12
Start-Sleep 1
Stop-Process -Id $form.Id; Start-Sleep 1
Click ($mid + 165) 168
Start-Sleep 2
Shot 'dewdrop-4-closed'
Check 'a closed window gets nothing' ($pasted -and (Sent) -eq '') "sent: $(Sent)"

Start-Sleep 5
$form = OpenChat
Wish 'fourth'
[Windows.Forms.SendKeys]::SendWait('{ENTER}')
Check 'after a problem it works again' (Until { (Draft) -like 'Better: fourth*' } 12) "draft: $(Draft)"
Stop-Process -Id $form.Id

Start-Process $exe -ArgumentList '--quit' -Wait

# The name, spoken by Windows' own voice into files.
Add-Type -AssemblyName System.Speech
function Hears($words) {
  $file = Join-Path $env:TEMP "$([guid]::NewGuid()).wav"
  $voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $voice.SetOutputToWaveFile($file, (New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo 16000, Sixteen, Mono))
  $voice.Speak($words); $voice.Dispose()
  $p = Start-Process $exe -ArgumentList '--hear', $file -PassThru
  if (-not $p.WaitForExit(40000)) { $p.Kill(); return 'no answer' }
  if (Test-Path "$file.txt") { Get-Content "$file.txt" -Raw } else { "stopped with code $($p.ExitCode)" }
}
$name = Hears 'Hey Dewdrop.'
if ($name -like 'Err*') { Write-Host "INFO  this Windows cannot recognize speech: $name" }
else {
  Check 'hears its name' ($name -like 'Ok(1)*') $name
  $other = Hears 'Hello there. What is the weather like today? Hey, you dropped something. Please open the window and drop the keys.'
  Check 'does not hear it in other words' ($other -like 'Ok(0)*') $other
}
if ($failed) { throw "Failed: $($failed -join ', ')" }
