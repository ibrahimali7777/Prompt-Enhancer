//! Everything Dewdrop can do to other apps. It can paste its prompt, take that paste back,
//! and press Enter in the same place. There is no code for clicking, for other keys, or
//! for reading what is in a window; only window titles are looked at, to find an AI.

use crate::win;
use island_core::{belongs_to, one_line, page_of};
use std::thread::sleep;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::WindowsAndMessaging::*;

fn text_of(read: impl Fn(&mut [u16]) -> i32) -> String {
    let mut buffer = [0u16; 512];
    let length = read(&mut buffer).max(0) as usize;
    String::from_utf16_lossy(&buffer[..length])
}

fn title(window: HWND) -> String {
    text_of(|b| unsafe { GetWindowTextW(window, b) })
}

fn class(window: HWND) -> String {
    text_of(|b| unsafe { GetClassNameW(window, b) })
}

/// In a terminal, a line break runs a command and Ctrl+Z means something else.
fn is_terminal(window: HWND) -> bool {
    ["ConsoleWindowClass", "CASCADIA_HOSTING_WINDOW_CLASS", "mintty", "PuTTY", "org.wezfurlong.wezterm"].contains(&class(window).as_str())
}

/// True for a window somebody could be writing in: not the taskbar, the desktop or this app.
pub fn can_take_words(window: HWND) -> bool {
    let mut owner = 0;
    unsafe { GetWindowThreadProcessId(window, Some(&mut owner)) };
    let shell = ["Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Progman", "WorkerW", "XamlExplorerHostIslandWindow", "ForegroundStaging"];
    let tool = unsafe { GetWindowLongW(window, GWL_EXSTYLE) } as u32 & WS_EX_TOOLWINDOW.0 != 0;
    owner != 0 && owner != std::process::id() && !tool && !shell.contains(&class(window).as_str()) && !title(window).is_empty()
}

/// Brings a window to the front, and is only happy once it is really there.
fn bring(window: HWND) -> bool {
    unsafe {
        if !IsWindow(Some(window)).as_bool() {
            return false;
        }
        let front = GetForegroundWindow();
        if front != window {
            // Windows only lets the app in front hand over the front.
            let (own, other) = (GetCurrentThreadId(), GetWindowThreadProcessId(front, None));
            let joined = other != 0 && other != own && AttachThreadInput(own, other, true).as_bool();
            let _ = SetForegroundWindow(window);
            if joined {
                let _ = AttachThreadInput(own, other, false);
            }
        }
        until(900, || GetForegroundWindow() == window)
    }
}

fn until(ms: u64, ready: impl Fn() -> bool) -> bool {
    let start = Instant::now();
    while !ready() {
        if start.elapsed() > Duration::from_millis(ms) {
            return false;
        }
        sleep(Duration::from_millis(15));
    }
    true
}

/// Presses one of the three allowed keys: V or Z together with Ctrl, or Enter alone.
fn press(key: Key) -> bool {
    // Keys the person still holds would change what this means.
    let held = [VK_SHIFT, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN];
    if !until(1500, || held.iter().all(|k| unsafe { GetAsyncKeyState(i32::from(k.0)) } >= 0)) {
        return false;
    }
    let (with_control, key) = match key {
        Key::Paste => (true, VK_V),
        Key::Undo => (true, VK_Z),
        Key::Enter => (false, VK_RETURN),
    };
    let input = |key: VIRTUAL_KEY, up: bool| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: key,
                wScan: unsafe { MapVirtualKeyW(key.0.into(), MAPVK_VK_TO_VSC) } as u16,
                dwFlags: if up { KEYEVENTF_KEYUP } else { KEYBD_EVENT_FLAGS(0) },
                ..Default::default()
            },
        },
    };
    let mut keys = vec![input(key, false), input(key, true)];
    if with_control {
        keys.insert(0, input(VK_CONTROL, false));
        keys.push(input(VK_CONTROL, true));
    }
    unsafe { SendInput(&keys, size_of::<INPUT>() as i32) as usize == keys.len() }
}

enum Key {
    Paste,
    Undo,
    Enter,
}

/// Where the prompt was pasted.
pub struct Place {
    window: usize,
    title: String,
    terminal: bool,
    pub name: String,
}

/// Finds the window of this AI, or opens its page and waits for it. Without an AI it is
/// the window that was last in front.
pub fn find(target: Option<&'static str>, last: usize) -> Result<Place, String> {
    let window = match target.and_then(page_of) {
        None => HWND(last as *mut _),
        Some((name, page)) => {
            let target = target.unwrap_or_default();
            let look = || {
                let front = win::foreground();
                std::iter::once(front).chain(win::ordinary_windows().into_iter().map(|w| w.0)).find(|&w| belongs_to(&title(w), target))
            };
            match look() {
                Some(window) => window,
                None => {
                    win::open_page(page);
                    if !until(20_000, || look().is_some()) {
                        return Err(format!("{name} did not open. Open it, then try again."));
                    }
                    sleep(Duration::from_millis(2500)); // its text box appears after its title
                    look().ok_or(format!("{name} was closed."))?
                }
            }
        }
    };
    if window.is_invalid() || !can_take_words(window) || !bring(window) {
        return Err("Click where the prompt should go, then try again.".into());
    }
    let title = title(window);
    let name = match target.and_then(page_of) {
        Some((name, _)) => name.to_owned(),
        None => title.replace('—', "-").rsplit(" - ").next().unwrap_or(&title).trim().chars().take(24).collect(),
    };
    Ok(Place { window: window.0 as usize, terminal: is_terminal(window), title, name })
}

impl Place {
    fn window(&self) -> HWND {
        HWND(self.window as *mut _)
    }

    /// True if this is still the page it was. A terminal changes its title all the time.
    fn same(&self) -> bool {
        bring(self.window()) && (self.terminal || title(self.window()) == self.title)
    }

    pub fn words_for(&self, prompt: &str) -> String {
        if self.terminal { one_line(prompt) } else { prompt.to_owned() }
    }

    /// The prompt has to be on the clipboard already.
    pub fn paste(&mut self) -> bool {
        if !bring(self.window()) || !press(Key::Paste) {
            return false;
        }
        sleep(Duration::from_millis(450)); // the app reads the clipboard now
        // Many apps change their title as soon as something is written, like "*Untitled".
        self.title = title(self.window());
        unsafe { GetForegroundWindow() == self.window() }
    }

    pub fn take_back(&self) {
        if !self.terminal && self.same() {
            press(Key::Undo);
        }
    }

    pub fn press_enter(&self) -> Result<(), String> {
        if !self.same() {
            return Err(format!("{} has changed. Press Enter there yourself.", self.name));
        }
        if press(Key::Enter) { Ok(()) } else { Err("Press Enter there yourself.".into()) }
    }
}
