//! The few Windows functions the island needs, wrapped so the rest stays safe code.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::Arc;
use std::time::{Duration, Instant};
use windows::core::{w, Result, HSTRING, PCWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Dwm::{DwmFlush, DwmGetWindowAttribute, DWMWA_CLOAKED};
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, CreateRoundRectRgn, DeleteDC, DeleteObject, GetDC, GetDIBits, GetMonitorInfoW, GetStockObject,
    MonitorFromPoint, ReleaseDC, SelectObject, SetWindowRgn, UpdateWindow, BITMAPINFO, BITMAPINFOHEADER, BLACK_BRUSH, DIB_RGB_COLORS, HBITMAP, HBRUSH,
    HDC, HGDIOBJ, MONITORINFO, MONITOR_DEFAULTTOPRIMARY, SRCCOPY,
};
use windows::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};
use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
use windows::Win32::System::DataExchange::*;
use windows::Win32::System::Memory::*;
use windows::Win32::System::Ole::CF_UNICODETEXT;
use windows::Win32::System::Registry::{RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, REG_SZ, RRF_RT_REG_SZ};
use windows::Win32::System::ProcessStatus::EmptyWorkingSet;
use windows::Win32::System::Threading::{CreateMutexW, GetCurrentProcessId, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_QUOTA};
use windows::Win32::UI::HiDpi::{GetDpiForSystem, GetDpiForWindow};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::*;

/// Things Windows tells us about.
#[derive(Debug, PartialEq)]
pub enum Event {
    Clipboard,
    Hotkey,
    Voice,
    Layout,
    Fullscreen(bool),
    ShellRestarted,
    Show,
    Quit,
    /// The panel is open, whether or not windows should move for it.
    Open(bool),
}

const STRIP_MESSAGE: u32 = WM_APP + 0x51;
const SUBCLASS_ID: usize = 1;

struct Hook {
    events: Sender<Event>,
    taskbar_created: u32,
    show: u32,
    quit: u32,
}

/// Runs inside Windows' own message handling, so it only passes the news on.
/// Calling Explorer back from here could freeze both programs.
unsafe extern "system" fn on_message(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM, _: usize, data: usize) -> LRESULT {
    // SAFETY: `watch` leaks this Hook, so it lives as long as the program.
    let hook = unsafe { &*(data as *const Hook) };
    if msg == WM_STYLECHANGING && w.0 as i32 == GWL_EXSTYLE.0 {
        // SAFETY: Windows passes a STYLESTRUCT with this message, to be changed here.
        let style = unsafe { &mut *(l.0 as *mut STYLESTRUCT) };
        style.styleNew = off_the_taskbar(style.styleNew);
    }
    let event = match msg {
        WM_CLIPBOARDUPDATE => Some(Event::Clipboard),
        WM_HOTKEY if w.0 == 2 => Some(Event::Voice),
        WM_HOTKEY => Some(Event::Hotkey),
        WM_DISPLAYCHANGE | WM_DPICHANGED => Some(Event::Layout),
        STRIP_MESSAGE if w.0 as u32 == ABN_POSCHANGED => Some(Event::Layout),
        STRIP_MESSAGE if w.0 as u32 == ABN_FULLSCREENAPP => Some(Event::Fullscreen(l.0 != 0)),
        m if m == hook.taskbar_created => Some(Event::ShellRestarted),
        m if m == hook.show => Some(Event::Show),
        m if m == hook.quit => Some(Event::Quit),
        _ => None,
    };
    if let Some(event) = event {
        let _ = hook.events.send(event);
    }
    unsafe { DefSubclassProc(hwnd, msg, w, l) }
}

/// A tool window never gets a button on the taskbar, also not after it was hidden.
fn off_the_taskbar(style: u32) -> u32 {
    (style | WS_EX_TOOLWINDOW.0) & !WS_EX_APPWINDOW.0
}

fn show_message() -> u32 {
    unsafe { RegisterWindowMessageW(w!("DewdropIslandShow")) }
}

fn quit_message() -> u32 {
    unsafe { RegisterWindowMessageW(w!("DewdropIslandQuit")) }
}

/// Presses the keyboard's media keys, which every music and video app understands.
pub fn press_media_key(name: &str) {
    let key = match name {
        "previous" => VK_MEDIA_PREV_TRACK,
        "play" => VK_MEDIA_PLAY_PAUSE,
        "next" => VK_MEDIA_NEXT_TRACK,
        "quieter" => VK_VOLUME_DOWN,
        "louder" => VK_VOLUME_UP,
        _ => return,
    };
    let press = |flags| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: key, dwFlags: KEYEVENTF_EXTENDEDKEY | flags, ..Default::default() } },
    };
    unsafe { SendInput(&[press(KEYBD_EVENT_FLAGS(0)), press(KEYEVENTF_KEYUP)], size_of::<INPUT>() as i32) };
}

/// While the island is closed it needs very little memory, but Windows only takes back
/// what an app no longer uses when it runs short. This hands it back at once. Whatever
/// is needed again returns by itself.
pub fn give_memory_back(own_processes: &[u32]) {
    for &id in own_processes {
        unsafe {
            if let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SET_QUOTA, false, id) {
                let _ = EmptyWorkingSet(process);
                let _ = CloseHandle(process);
            }
        }
    }
}

/// Returns false if a copy is already open, after asking it to appear. Starting the app
/// with `--quit` ends that copy instead, for installers and scripts.
pub fn first_copy() -> bool {
    let open = || unsafe {
        let mutex = CreateMutexW(None, false, w!("DewdropIslandRunning"));
        (GetLastError() == ERROR_ALREADY_EXISTS, mutex)
    };
    let ask = |message| {
        let _ = unsafe { PostMessageW(Some(HWND_BROADCAST), message, WPARAM(0), LPARAM(0)) };
    };
    if std::env::args().any(|a| a == "--quit") {
        // A copy that is still starting cannot hear this yet, so ask until it is gone.
        for _ in 0..100 {
            let (running, mutex) = open();
            if let Ok(mutex) = mutex {
                let _ = unsafe { CloseHandle(mutex) };
            }
            if !running {
                break;
            }
            ask(quit_message());
            std::thread::sleep(Duration::from_millis(150));
        }
        return false;
    }
    // This handle stays open on purpose: Windows closes it when the app ends.
    let (running, _mutex) = open();
    if running {
        ask(show_message());
    }
    !running
}

pub fn watch(hwnd: HWND, events: Sender<Event>) -> Result<()> {
    unsafe {
        let hook = Hook { events, taskbar_created: RegisterWindowMessageW(w!("TaskbarCreated")), show: show_message(), quit: quit_message() };
        let data = Box::into_raw(Box::new(hook)) as usize;
        SetWindowSubclass(hwnd, Some(on_message), SUBCLASS_ID, data).ok()?;
        // The taskbar only looks again when the window appears.
        let _ = ShowWindow(hwnd, SW_HIDE);
        SetWindowLongW(hwnd, GWL_EXSTYLE, GetWindowLongW(hwnd, GWL_EXSTYLE));
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        AddClipboardFormatListener(hwnd)?;
        if RegisterHotKey(Some(hwnd), 1, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, VK_SPACE.0.into()).is_err() {
            eprintln!("Ctrl+Shift+Space is already used by another app.");
        }
        if RegisterHotKey(Some(hwnd), 2, MOD_ALT | MOD_SHIFT | MOD_NOREPEAT, VK_SPACE.0.into()).is_err() {
            eprintln!("Alt+Shift+Space is already used by another app.");
        }
    }
    Ok(())
}

// ---------- Clipboard ----------

struct OpenedClipboard;

impl OpenedClipboard {
    /// Another app can hold the clipboard for a moment, so try a few times.
    fn new(owner: Option<HWND>) -> Result<Self> {
        for _ in 0..9 {
            if unsafe { OpenClipboard(owner) }.is_ok() {
                return Ok(Self);
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        unsafe { OpenClipboard(owner) }.map(|_| Self)
    }
}

impl Drop for OpenedClipboard {
    fn drop(&mut self) {
        let _ = unsafe { CloseClipboard() };
    }
}

/// The copied text, or None if there is none or a password manager marked it private.
pub fn read_clipboard(max_units: usize) -> Result<Option<String>> {
    unsafe {
        for name in [w!("ExcludeClipboardContentFromMonitorProcessing"), w!("CanIncludeInClipboardHistory"), w!("Clipboard Viewer Ignore")] {
            if IsClipboardFormatAvailable(RegisterClipboardFormatW(name)).is_ok() {
                return Ok(None);
            }
        }
        if IsClipboardFormatAvailable(CF_UNICODETEXT.0.into()).is_err() {
            return Ok(None);
        }
        let _open = OpenedClipboard::new(None)?;
        let memory = HGLOBAL(GetClipboardData(CF_UNICODETEXT.0.into())?.0);
        let units = GlobalSize(memory) / 2;
        let start = GlobalLock(memory) as *const u16;
        if start.is_null() {
            return Ok(None);
        }
        // SAFETY: Windows keeps this block valid until GlobalUnlock; `units` is its size.
        let all = std::slice::from_raw_parts(start, units);
        let end = all.iter().position(|&u| u == 0).unwrap_or(units);
        let text = (end <= max_units).then(|| String::from_utf16_lossy(&all[..end]));
        let _ = GlobalUnlock(memory);
        Ok(text)
    }
}

pub fn write_clipboard(owner: HWND, text: &str) -> Result<()> {
    let units: Vec<u16> = text.encode_utf16().chain([0]).collect();
    unsafe {
        let _open = OpenedClipboard::new(Some(owner))?;
        let memory = GlobalAlloc(GMEM_MOVEABLE, units.len() * 2)?;
        let start = GlobalLock(memory) as *mut u16;
        if start.is_null() {
            let _ = GlobalFree(Some(memory));
            return Err(windows::core::Error::from_thread());
        }
        std::ptr::copy_nonoverlapping(units.as_ptr(), start, units.len());
        let _ = GlobalUnlock(memory);
        EmptyClipboard()?;
        // From here Windows owns the memory, unless this fails.
        if let Err(err) = SetClipboardData(CF_UNICODETEXT.0.into(), Some(HANDLE(memory.0))) {
            let _ = GlobalFree(Some(memory));
            return Err(err);
        }
    }
    Ok(())
}

// ---------- Strip kept clear at the top of the screen ----------

#[derive(Default)]
pub struct Strip {
    active: bool, // Windows tells us about full-screen apps
    held: bool, // and keeps the strip clear
    current: RECT,
}

impl Strip {
    fn send(hwnd: HWND, message: u32, rc: RECT) -> (usize, RECT) {
        let mut data = APPBARDATA {
            cbSize: size_of::<APPBARDATA>() as u32,
            hWnd: hwnd,
            uCallbackMessage: STRIP_MESSAGE,
            uEdge: ABE_TOP,
            rc,
            lParam: LPARAM(0),
        };
        (unsafe { SHAppBarMessage(message, &mut data) }, data.rc)
    }

    /// Returns where the strip starts, in real pixels.
    pub fn reserve(&mut self, hwnd: HWND, screen: RECT, height: i32) -> i32 {
        if !self.active {
            self.listen(hwnd);
        }
        if !self.active {
            return screen.top;
        }
        self.held = true;
        // Windows moves the wish below a taskbar docked at the top.
        let wish = RECT { bottom: screen.top + height, ..screen };
        let (_, mut rc) = Self::send(hwnd, ABM_QUERYPOS, wish);
        rc.bottom = rc.top + height;
        // Setting an unchanged position would only make every other bar move again.
        if rc != self.current {
            Self::send(hwnd, ABM_SETPOS, rc);
            self.current = rc;
        }
        rc.top
    }

    /// Only asks to be told about full-screen apps, without keeping any place clear.
    pub fn listen(&mut self, hwnd: HWND) {
        if self.active && !self.held {
            return;
        }
        self.release(hwnd);
        self.active = Self::send(hwnd, ABM_NEW, RECT::default()).0 != 0;
        self.current = RECT::default();
    }

    pub fn release(&mut self, hwnd: HWND) {
        self.held = false;
        if self.active {
            self.active = false;
            Self::send(hwnd, ABM_REMOVE, RECT::default());
        }
    }

    /// Explorer forgets every strip when it restarts.
    pub fn forget(&mut self) {
        self.active = false;
        self.held = false;
    }
}

// ---------- Window ----------

pub fn screen() -> RECT {
    unsafe {
        let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
        let _ = GetMonitorInfoW(MonitorFromPoint(POINT::default(), MONITOR_DEFAULTTOPRIMARY), &mut info);
        info.rcMonitor
    }
}

pub fn scale(hwnd: HWND) -> f64 {
    f64::from(unsafe { GetDpiForWindow(hwnd) }.max(96)) / 96.0
}

pub fn cursor() -> POINT {
    let mut p = POINT::default();
    let _ = unsafe { GetCursorPos(&mut p) };
    p
}

/// True while a mouse button is held down; for some people the right one is the main one.
pub fn pressed() -> bool {
    [VK_LBUTTON, VK_RBUTTON].iter().any(|key| unsafe { GetAsyncKeyState(i32::from(key.0)) } < 0)
}

pub fn bounds(hwnd: HWND) -> Option<RECT> {
    let mut r = RECT::default();
    unsafe { IsWindowVisible(hwnd).as_bool() && GetWindowRect(hwnd, &mut r).is_ok() }.then_some(r)
}

pub fn place(hwnd: HWND, x: i32, y: i32, width: i32, height: i32) {
    let _ = unsafe { SetWindowPos(hwnd, Some(HWND_TOPMOST), x, y, width, height, SWP_NOACTIVATE) };
}

pub fn show(hwnd: HWND, visible: bool) {
    let _ = unsafe { ShowWindow(hwnd, if visible { SW_SHOWNOACTIVATE } else { SW_HIDE }) };
}

pub fn foreground() -> HWND {
    unsafe { GetForegroundWindow() }
}

pub fn set_foreground(hwnd: HWND) {
    let _ = unsafe { SetForegroundWindow(hwnd) };
}

/// Other apps' ordinary windows that are not minimized.
pub fn ordinary_windows() -> Vec<(HWND, RECT)> {
    let mut found = vec![];
    unsafe {
        let mut next = GetTopWindow(None);
        for _ in 0..5000 {
            let Ok(h) = next else { break };
            next = GetWindow(h, GW_HWNDNEXT);
            let style = WINDOW_STYLE(GetWindowLongW(h, GWL_STYLE) as u32);
            let ex_style = WINDOW_EX_STYLE(GetWindowLongW(h, GWL_EXSTYLE) as u32);
            let framed = style.0 & (WS_CAPTION | WS_THICKFRAME).0 != 0;
            let mut owner = 0;
            GetWindowThreadProcessId(h, Some(&mut owner));
            // Without this the island would push itself away.
            if owner == GetCurrentProcessId() || !movable(h) || !framed || ex_style.contains(WS_EX_TOOLWINDOW) || GetWindow(h, GW_OWNER).is_ok() {
                continue;
            }
            let mut cloaked = 0u32;
            let _ = DwmGetWindowAttribute(h, DWMWA_CLOAKED, (&raw mut cloaked).cast(), 4);
            if let Some(rect) = bounds(h).filter(|_| cloaked == 0) {
                found.push((h, rect));
            }
        }
    }
    found
}

fn movable(h: HWND) -> bool {
    unsafe { IsWindowVisible(h).as_bool() && !IsIconic(h).as_bool() }
}

/// Keeps its size, so the app has nothing to redraw.
fn put(h: HWND, x: i32, y: i32) {
    // Chrome and Edge refuse to be moved while maximized if they are asked first,
    // so the last one skips asking.
    let quiet = SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS | SWP_NOSENDCHANGING;
    let _ = unsafe { SetWindowPos(h, None, x, y, 0, 0, quiet) };
}

fn overlaps(a: RECT, b: RECT) -> bool {
    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

/// True if another app's window reaches into this area.
pub fn covers(area: RECT) -> bool {
    ordinary_windows().into_iter().any(|(_, r)| overlaps(r, area))
}

struct Moved {
    window: HWND,
    x: i32,
    from: i32,
    to: i32,
    maximized: bool,
}

impl Moved {
    /// False once the window was closed, minimized or changed to or from maximized.
    fn usable(&self) -> bool {
        movable(self.window) && unsafe { IsZoomed(self.window).as_bool() } == self.maximized
    }
}

enum Order {
    Open(bool),
    End(Sender<()>),
}

/// Moves other windows out of the open panel's way, and puts them back afterwards.
/// It moves only those windows. Changing the reserved strip instead would make
/// Windows rearrange the whole desktop, icons included, every time.
pub struct Aside {
    orders: Sender<Order>,
    busy: Arc<AtomicBool>,
}

const GLIDE: Duration = Duration::from_millis(240);
const STEP: Duration = Duration::from_millis(8);
/// Time other apps need to finish moving.
const SETTLE: Duration = Duration::from_millis(300);

fn in_the_way(zone: RECT) -> Vec<Moved> {
    let mut work = RECT::default();
    let _ = unsafe { SystemParametersInfoW(SPI_GETWORKAREA, 0, Some((&raw mut work).cast()), Default::default()) };
    let windows = ordinary_windows().into_iter().filter(|(_, r)| overlaps(*r, zone));
    windows
        .map(|(window, r)| {
            let maximized = unsafe { IsZoomed(window).as_bool() };
            // A maximized window hangs over the edge a little.
            let edge = if maximized { (work.top - r.top).clamp(0, 20) } else { 0 };
            Moved { window, x: r.left, from: r.top, to: zone.bottom - edge, maximized }
        })
        .collect()
}

impl Aside {
    /// `zone` is the open panel in real pixels.
    pub fn new(zone: impl Fn() -> RECT + Send + 'static) -> Self {
        let (orders, inbox) = channel();
        let busy = Arc::new(AtomicBool::new(false));
        let is_busy = busy.clone();
        std::thread::spawn(move || {
            let mut moved: Vec<Moved> = vec![];
            let (mut open, mut progress) = (false, 0.0); // 0: all in their own place, 1: all out of the way
            let mut last = Instant::now();
            loop {
                let resting = progress == if open { 1.0 } else { 0.0 };
                let order = if resting { inbox.recv().ok() } else { inbox.try_recv().ok() };
                match order {
                    Some(Order::Open(value)) if value != open => {
                        open = value;
                        if open && moved.is_empty() {
                            moved = in_the_way(zone());
                        }
                        // Leave alone any window the user has moved since.
                        if !open && resting && last.elapsed() > SETTLE {
                            moved.retain(|m| bounds(m.window).is_some_and(|at| (at.left, at.top) == (m.x, m.to)));
                        }
                        if resting {
                            last = Instant::now();
                        }
                    }
                    Some(Order::Open(_)) => continue,
                    Some(Order::End(done)) => {
                        moved.iter().filter(|m| m.usable()).for_each(|m| put(m.window, m.x, m.from));
                        let _ = done.send(());
                        return;
                    }
                    None if resting => return, // the app is closing
                    None => {}
                }
                // One small step. Changing direction half-way simply turns it round.
                let change = last.elapsed().as_secs_f64() / GLIDE.as_secs_f64();
                last = Instant::now();
                progress = f64::clamp(progress + if open { change } else { -change }, 0.0, 1.0);
                let eased = progress * progress * (3.0 - 2.0 * progress);
                for m in moved.iter().filter(|m| m.usable()) {
                    put(m.window, m.x, m.from + (f64::from(m.to - m.from) * eased).round() as i32);
                }
                if !open && progress == 0.0 {
                    moved.clear();
                    is_busy.store(false, Ordering::Relaxed);
                } else {
                    is_busy.store(true, Ordering::Relaxed);
                    std::thread::sleep(STEP);
                }
            }
        });
        Self { orders, busy }
    }

    pub fn set(&self, open: bool) {
        if open {
            self.busy.store(true, Ordering::Relaxed);
        }
        let _ = self.orders.send(Order::Open(open));
    }

    /// True while windows are out of the way, or on their way back.
    pub fn busy(&self) -> bool {
        self.busy.load(Ordering::Relaxed)
    }

    /// Puts everything back at once, for when the app closes.
    pub fn end(&self) {
        let (done, wait) = channel();
        if self.orders.send(Order::End(done)).is_ok() {
            let _ = wait.recv_timeout(Duration::from_millis(500));
        }
    }
}

/// A picture of what is behind the island, for the glass. Only the small part of the
/// screen under the island is read. The picture stays in memory just long enough to
/// draw the glass, and is never saved or sent anywhere. Returns width, height and the pixels.
pub fn picture_behind(own: HWND, area: RECT) -> Option<Vec<u8>> {
    if can_leave_out() {
        // The island is left out of pictures only for this short moment, so the user's
        // own screenshots still show it.
        let picture = unsafe { SetWindowDisplayAffinity(own, WDA_EXCLUDEFROMCAPTURE) }.is_ok().then(|| {
            // Windows needs to draw the screen once more before the island is gone from it.
            for _ in 0..2 {
                let _ = unsafe { DwmFlush() };
            }
            picture(area, false)
        });
        let _ = unsafe { SetWindowDisplayAffinity(own, WDA_NONE) };
        if let Some(Some(picture)) = picture {
            return Some(picture);
        }
    }
    picture(area, true)
}

/// Older versions of Windows cannot leave one window out of a picture of the screen.
fn can_leave_out() -> bool {
    let mut text = [0u16; 16];
    let mut size = size_of_val(&text) as u32;
    let read = unsafe {
        RegGetValueW(HKEY_LOCAL_MACHINE, w!("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion"), w!("CurrentBuildNumber"), RRF_RT_REG_SZ, None, Some(text.as_mut_ptr().cast()), Some(&mut size))
    };
    let build = String::from_utf16_lossy(&text);
    read.is_ok() && build.trim_end_matches('\0').parse::<u32>().is_ok_and(|build| build >= 19041)
}

/// Of the whole screen, or only of the wallpaper and icons.
fn picture(area: RECT, desktop_only: bool) -> Option<Vec<u8>> {
    const RENDER_FULL_CONTENT: PRINT_WINDOW_FLAGS = PRINT_WINDOW_FLAGS(2);
    let (width, height) = (area.right - area.left, area.bottom - area.top);
    if width <= 0 || height <= 0 {
        return None;
    }
    let mut pixels = vec![0u8; (width * height * 4) as usize];
    let drawn = unsafe {
        let desktop = GetShellWindow();
        let whole = if desktop_only { bounds(desktop)? } else { area };
        let screen = GetDC(None);
        let canvas = |w, h| {
            let (dc, bitmap) = (CreateCompatibleDC(Some(screen)), CreateCompatibleBitmap(screen, w, h));
            (dc, bitmap, SelectObject(dc, bitmap.into()))
        };
        let remove = |(dc, bitmap, old): (HDC, HBITMAP, HGDIOBJ)| {
            SelectObject(dc, old);
            let _ = DeleteObject(bitmap.into());
            let _ = DeleteDC(dc);
        };
        let part = canvas(width, height);
        let copied = if desktop_only {
            let all = canvas(whole.right - whole.left, whole.bottom - whole.top);
            let copied = PrintWindow(desktop, all.0, RENDER_FULL_CONTENT).as_bool()
                && BitBlt(part.0, 0, 0, width, height, Some(all.0), area.left - whole.left, area.top - whole.top, SRCCOPY).is_ok();
            remove(all);
            copied
        } else {
            BitBlt(part.0, 0, 0, width, height, Some(screen), area.left, area.top, SRCCOPY).is_ok()
        };
        SelectObject(part.0, part.2);
        let header = BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: width, biHeight: -height, biPlanes: 1, biBitCount: 32, ..Default::default() };
        let mut info = BITMAPINFO { bmiHeader: header, ..Default::default() };
        // SAFETY: `pixels` has room for exactly this many 32-bit pixels.
        let read = copied && GetDIBits(part.0, part.1, 0, height as u32, Some(pixels.as_mut_ptr().cast()), &mut info, DIB_RGB_COLORS) != 0;
        remove(part);
        ReleaseDC(None, screen);
        read
    };
    // Some desktops refuse, and give an empty picture.
    if !drawn || desktop_only && !pixels.iter().enumerate().any(|(i, &v)| i % 4 != 3 && v > 3) {
        return None;
    }
    Some([&(width as u32).to_le_bytes()[..], &(height as u32).to_le_bytes(), &pixels].concat())
}

// ---------- Starting with Windows ----------

const RUN: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
const RUN_NAME: PCWSTR = w!("Dewdrop Island");

pub fn starts_with_windows() -> bool {
    unsafe { RegGetValueW(HKEY_CURRENT_USER, RUN, RUN_NAME, RRF_RT_REG_SZ, None, None, None) }.is_ok()
}

pub fn start_with_windows(on: bool) {
    let Ok(exe) = std::env::current_exe() else { return };
    let command: Vec<u16> = format!("\"{}\"", exe.display()).encode_utf16().chain([0]).collect();
    let _ = unsafe {
        if on {
            RegSetKeyValueW(HKEY_CURRENT_USER, RUN, RUN_NAME, REG_SZ.0, Some(command.as_ptr().cast()), (command.len() * 2) as u32)
        } else {
            RegDeleteKeyValueW(HKEY_CURRENT_USER, RUN, RUN_NAME)
        }
    };
}

/// Opens Claude's website in the normal browser.
pub fn open_claude() {
    open_page("https://claude.ai/");
}

/// Only called with addresses that are written in this program.
pub fn open_page(address: &'static str) {
    unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(address), None, None, SW_SHOWNORMAL) };
}

/// Opens a folder in File Explorer.
pub fn open_folder(folder: &std::path::Path) -> bool {
    let done = unsafe { ShellExecuteW(None, w!("explore"), &HSTRING::from(folder), None, None, SW_SHOWNORMAL) };
    done.0 as usize > 32
}

// ---------- Quick-start pill ----------
// The web view takes a moment to start, so Windows draws the resting island until then.

const SPLASH: PCWSTR = w!("DewdropIslandSplash");

unsafe extern "system" fn on_splash(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if msg == WM_TIMER {
        let _ = unsafe { DestroyWindow(hwnd) };
        return LRESULT(0);
    }
    unsafe { DefWindowProcW(hwnd, msg, w, l) }
}

pub fn start_splash(position: f64, window_width: f64) {
    unsafe {
        let class = WNDCLASSW { lpfnWndProc: Some(on_splash), hbrBackground: HBRUSH(GetStockObject(BLACK_BRUSH).0), lpszClassName: SPLASH, ..Default::default() };
        RegisterClassW(&class);
        // Same place and size as the resting island in style.css.
        let screen = screen();
        let scale = f64::from(GetDpiForSystem()) / 96.0;
        let px = |v: f64| (v * scale).round() as i32;
        let (width, height) = (px(108.0), px(30.0));
        let room = f64::from(screen.right - screen.left) - window_width * scale;
        let x = screen.left + (room.max(0.0) * position + (window_width.min(f64::from(screen.right - screen.left) / scale) * scale - f64::from(width)) / 2.0).round() as i32;
        let style = WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT;
        let Ok(hwnd) = CreateWindowExW(style, SPLASH, w!(""), WS_POPUP, x, screen.top + px(14.0), width, height, None, None, None, None) else {
            return;
        };
        SetWindowRgn(hwnd, Some(CreateRoundRectRgn(0, 0, width + 1, height + 1, height, height)), false);
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        let _ = UpdateWindow(hwnd);
    }
}

/// Leaves a short overlap, so the real island is on screen before this goes.
pub fn end_splash() {
    unsafe {
        if let Ok(hwnd) = FindWindowW(SPLASH, None) {
            SetTimer(Some(hwnd), 1, 200, None);
        }
    }
}

// ---------- Encryption tied to the current Windows user ----------

fn crypt(input: &[u8], protect: bool) -> Result<Vec<u8>> {
    unsafe {
        let data = CRYPT_INTEGER_BLOB { cbData: input.len() as u32, pbData: input.as_ptr() as *mut u8 };
        let mut out = CRYPT_INTEGER_BLOB::default();
        if protect {
            CryptProtectData(&data, PCWSTR::null(), None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)?;
        } else {
            CryptUnprotectData(&data, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)?;
        }
        // SAFETY: on success Windows filled `out`, and it is ours to free.
        let result = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(out.pbData.cast())));
        Ok(result)
    }
}

pub fn encrypt(data: &[u8]) -> Result<Vec<u8>> {
    crypt(data, true)
}

pub fn decrypt(data: &[u8]) -> Result<Vec<u8>> {
    crypt(data, false)
}

pub fn error_box(text: &str) {
    unsafe { MessageBoxW(None, &HSTRING::from(text), w!("Dewdrop Island"), MB_ICONERROR) };
}
