use crate::dewdrop::{self, Choice, Dewdrop};
use crate::speech;
use crate::win::{self, Aside, Event, Strip};
use island_core::{Chat, History, Limit, Order, Preview, Reply, Tool, Usage, MAX_CHARS};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use std::{fs, thread};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::{NewWindowResponse, WebviewWindowBuilder};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WebviewUrl, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Environment8, ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
};
use windows::core::Interface;
use windows::Win32::Foundation::{HWND, RECT};

const WIDTH: f64 = 500.0;
const HEIGHT: f64 = 300.0;
const STRIP: f64 = 50.0; // height kept clear for the island
const PANEL: (f64, f64) = (460.0, 256.0); // the open panel in style.css, with a small gap below
const NOTE_CHARS: usize = 200_000;
/// Many apps copy in two steps. Reading between them blocks the second step and
/// makes the other app's copy fail, so wait until the clipboard has been quiet.
const CLIPBOARD_QUIET: Duration = Duration::from_millis(80);

#[derive(Serialize, Deserialize)]
#[serde(default)]
struct Saved {
    pinned: Vec<String>,
    note: String,
    position: f64, // 0 is far left, 1 is far right
    keep_clear: bool,
    move_aside: bool,
    auto_hide: bool,
    limits: Vec<Limit>,
    folders: Option<Vec<PathBuf>>,
    power: Option<Power>, // None until chosen
    pace: Pace,
    key: String, // for Gemini
    wake: bool,  // listen for "Hey Dewdrop"
    aloud: bool,
    style: String,
    target: String,
}

/// How fast the island moves.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Default)]
#[serde(rename_all = "lowercase")]
enum Pace {
    Slow,
    #[default]
    Normal,
    Fast,
    Off,
}

/// How strong the user's PC is.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Power {
    Low,
    High,
}

impl Default for Saved {
    fn default() -> Self {
        Self { pinned: vec![], note: String::new(), position: 0.5, keep_clear: true, move_aside: true, auto_hide: false, limits: vec![], folders: None, power: None, pace: Pace::Normal, key: String::new(), wake: false, aloud: true, style: "auto".into(), target: String::new() }
    }
}

/// Only used on the main thread. The lock is there because Tauri requires it.
struct Island {
    file: PathBuf,
    saved: Saved,
    history: History,
    paused: bool,
    own_copy: Option<String>,
    strip: Strip,
    strip_top: i32,
    drag: Option<(i32, f64)>,
    closed: bool, // to the background: only the small notch stays
    hidden_by_fullscreen: bool,
    previous_window: usize,
    events: Sender<Event>,
}

type Shared<'a> = State<'a, Mutex<Island>>;

fn lock<'a>(state: &'a Shared) -> MutexGuard<'a, Island> {
    state.lock().unwrap_or_else(|e| e.into_inner())
}

fn hwnd(window: &WebviewWindow) -> Option<HWND> {
    window.hwnd().ok()
}

impl Island {
    fn load(file: PathBuf, events: Sender<Event>) -> Self {
        let mut saved = match fs::read(&file) {
            Ok(bytes) => win::decrypt(&bytes)
                .ok()
                .and_then(|json| serde_json::from_slice(&json).ok())
                .unwrap_or_else(|| {
                    // Keep the unreadable file so the next save does not destroy it.
                    let _ = fs::rename(&file, file.with_extension("broken"));
                    Saved::default()
                }),
            Err(_) => Saved::default(),
        };
        if !(0.0..=1.0).contains(&saved.position) {
            saved.position = 0.5;
        }
        Self {
            file,
            history: History::new(saved.pinned.clone()),
            saved,
            paused: false,
            own_copy: None,
            strip: Strip::default(),
            strip_top: 0,
            drag: None,
            closed: false,
            hidden_by_fullscreen: false,
            previous_window: 0,
            events,
        }
    }

    fn save(&mut self) {
        self.saved.pinned = self.history.pinned_texts();
        let result = (|| -> Result<(), Box<dyn std::error::Error>> {
            let bytes = win::encrypt(&serde_json::to_vec(&self.saved)?)?;
            let temp = self.file.with_extension("tmp");
            fs::write(&temp, bytes)?;
            Ok(fs::rename(&temp, &self.file)?)
        })();
        if let Err(err) = result {
            eprintln!("Could not save: {err}");
        }
    }

    fn place(&self, window: HWND) {
        let (screen, scale) = (win::screen(), win::scale(window));
        let screen_width = screen.right - screen.left;
        let width = ((WIDTH * scale).round() as i32).min(screen_width);
        let height = ((HEIGHT * scale).round() as i32).min(screen.bottom - screen.top);
        let x = screen.left + (f64::from(screen_width - width) * self.saved.position).round() as i32;
        win::place(window, x, self.strip_top, width, height);
    }

    fn layout(&mut self, window: HWND) {
        if self.saved.keep_clear && !self.saved.auto_hide && !self.closed {
            let height = (STRIP * win::scale(window)).round() as i32;
            self.strip_top = self.strip.reserve(window, win::screen(), height);
        } else {
            self.strip.listen(window);
            self.strip_top = win::screen().top;
        }
        self.place(window);
    }

    fn update_visibility(&self, window: HWND) {
        win::show(window, !self.hidden_by_fullscreen);
    }

    fn set_closed(&mut self, page: &impl Emitter<tauri::Wry>, window: HWND, closed: bool) {
        self.closed = closed;
        self.layout(window);
        self.update_visibility(window);
        let _ = page.emit("closed", (closed,));
    }
}

// ---------- Commands the page can call ----------

#[derive(Serialize)]
struct PageState {
    note: String,
    paused: bool,
    #[serde(rename = "keepClear")]
    keep_clear: bool,
    #[serde(rename = "moveAside")]
    move_aside: bool,
    #[serde(rename = "autoHide")]
    auto_hide: bool,
    power: Option<Power>,
    pace: Pace,
    startup: bool,
    #[serde(rename = "hasKey")]
    has_key: bool,
    wake: bool,
    aloud: bool,
    style: String,
    target: String,
}

/// The page asks for this first, so it is running and the quick-start pill can go.
#[tauri::command]
fn state(island: Shared) -> PageState {
    win::end_splash();
    let island = lock(&island);
    PageState {
        note: island.saved.note.clone(),
        paused: island.paused,
        keep_clear: island.saved.keep_clear,
        move_aside: island.saved.move_aside,
        power: island.saved.power,
        pace: island.saved.pace,
        auto_hide: island.saved.auto_hide,
        startup: win::starts_with_windows(),
        has_key: !island.saved.key.is_empty(),
        wake: island.saved.wake,
        aloud: island.saved.aloud,
        style: island.saved.style.clone(),
        target: island.saved.target.clone(),
    }
}

#[tauri::command]
fn search(island: Shared, query: String) -> Vec<Preview> {
    lock(&island).history.search(&query)
}

#[tauri::command]
fn copy(window: WebviewWindow, island: Shared, id: u32) -> bool {
    let mut island = lock(&island);
    let (Some(hwnd), Some(text)) = (hwnd(&window), island.history.text(id).map(str::to_owned)) else {
        return false;
    };
    if let Err(err) = win::write_clipboard(hwnd, &text) {
        eprintln!("Could not copy: {err}");
        return false;
    }
    island.own_copy = Some(text.clone());
    island.history.add(text);
    true
}

#[tauri::command]
fn pin(island: Shared, id: u32) {
    let mut island = lock(&island);
    island.history.toggle_pin(id);
    island.save();
}

#[tauri::command]
fn remove(island: Shared, id: u32) {
    let mut island = lock(&island);
    island.history.remove(id);
    island.save();
}

#[tauri::command]
fn clear(island: Shared) {
    lock(&island).history.clear_unpinned();
}

#[tauri::command]
fn pause(island: Shared, on: bool) {
    lock(&island).paused = on;
}

#[tauri::command]
fn save_note(island: Shared, text: String) {
    let mut island = lock(&island);
    island.saved.note = text.chars().take(NOTE_CHARS).collect();
    island.save();
}

#[tauri::command]
fn set_keep_clear(window: WebviewWindow, island: Shared, on: bool) {
    let mut island = lock(&island);
    island.saved.keep_clear = on;
    if let Some(hwnd) = hwnd(&window) {
        island.layout(hwnd);
    }
    island.save();
}

#[tauri::command]
fn set_move_aside(island: Shared, aside: State<Aside>, on: bool) {
    let mut island = lock(&island);
    island.saved.move_aside = on;
    aside.set(on); // the switch is inside the open panel
    island.save();
}

#[tauri::command]
fn set_auto_hide(window: WebviewWindow, island: Shared, on: bool) {
    let mut island = lock(&island);
    island.saved.auto_hide = on;
    if let Some(hwnd) = hwnd(&window) {
        island.layout(hwnd);
    }
    island.save();
}

#[tauri::command]
fn set_startup(on: bool) {
    win::start_with_windows(on);
}

/// Closed to the background: it keeps saving copies and running the timer.
#[tauri::command]
fn set_hidden(window: WebviewWindow, island: Shared, on: bool) {
    let mut island = lock(&island);
    if let Some(hwnd) = hwnd(&window).filter(|_| island.closed != on) {
        island.set_closed(&window, hwnd, on);
    }
}

/// What is behind the island, for the glass. Off the main thread, because Windows
/// needs a moment to draw it.
#[tauri::command(async)]
fn glass(window: WebviewWindow) -> tauri::ipc::Response {
    let picture = hwnd(&window).and_then(|own| win::picture_behind(own, win::bounds(own)?));
    tauri::ipc::Response::new(picture.unwrap_or_default())
}

// ---------- Chat with the installed Claude Code ----------

#[tauri::command(async)]
fn chat_ready(chat: State<Chat>) -> bool {
    chat.ready()
}

fn keep_limits(app: &AppHandle, limits: Vec<Limit>) {
    if limits.is_empty() {
        return;
    }
    app.state::<Mutex<Usage>>().lock().unwrap_or_else(|e| e.into_inner()).claude_limits = limits.clone();
    let state = app.state::<Mutex<Island>>();
    let mut island = lock(&state);
    island.saved.limits = limits;
    island.save();
}

#[tauri::command(async)]
fn ask(app: AppHandle, island: Shared, chat: State<Chat>, text: String, copied: bool, fresh: bool) {
    let page = app.clone();
    let tell = move |reply: Reply| {
        if reply.done || reply.text.is_some() {
            let _ = page.emit("chat", (reply,));
        } else {
            keep_limits(&page, reply.limits);
        }
    };
    // Only the newest copied text, and only when the user asks about it.
    let newest = if copied { lock(&island).history.newest().map(str::to_owned) } else { None };
    if copied && newest.is_none() {
        return tell(Reply::problem("Copy some text first."));
    }
    let text: String = text.chars().take(8000).collect();
    chat.ask(&text, newest.as_deref(), fresh, tell);
}

#[tauri::command(async)]
fn stop_chat(chat: State<Chat>) {
    chat.stop();
}

/// Returns what went wrong, or nothing.
#[tauri::command(async)]
fn check_limits(app: AppHandle, chat: State<Chat>) -> &'static str {
    let (limits, problem) = chat.check_limits();
    keep_limits(&app, limits);
    problem
}

#[tauri::command]
fn copy_text(window: WebviewWindow, island: Shared, text: String) {
    if hwnd(&window).is_some_and(|hwnd| win::write_clipboard(hwnd, &text).is_ok()) {
        lock(&island).own_copy = Some(text);
    }
}

#[tauri::command]
fn open_claude() {
    win::open_claude();
}

#[tauri::command]
fn set_power(island: Shared, value: Power) {
    let mut island = lock(&island);
    island.saved.power = Some(value);
    island.save();
}

#[tauri::command]
fn set_pace(island: Shared, value: Pace) {
    let mut island = lock(&island);
    island.saved.pace = value;
    island.save();
}

/// Runs off the main thread, because a week of logs can take a moment.
#[tauri::command(async)]
fn usage(usage: State<Mutex<Usage>>) -> Vec<Tool> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs_f64();
    usage.lock().unwrap_or_else(|e| e.into_inner()).read(now)
}

#[tauri::command]
fn media(name: &str) {
    win::press_media_key(name);
}

#[tauri::command]
fn panel_open(window: WebviewWindow, island: Shared, aside: State<Aside>, open: bool) {
    use_little_memory(&window, !open);
    let island = lock(&island);
    let _ = island.events.send(Event::Open(open));
    aside.set(open && island.saved.move_aside);
}

#[tauri::command]
fn centre(window: WebviewWindow, island: Shared) {
    let mut island = lock(&island);
    island.saved.position = 0.5;
    if let Some(hwnd) = hwnd(&window) {
        island.place(hwnd);
    }
    island.save();
}

#[tauri::command]
fn folders(island: Shared) -> Vec<String> {
    let name = |f: &PathBuf| f.file_name().unwrap_or(f.as_os_str()).to_string_lossy().into_owned();
    lock(&island).saved.folders.iter().flatten().map(name).collect()
}

/// Runs off the main thread, so the island keeps working while the picker is open.
#[tauri::command(async)]
fn add_folder(app: AppHandle) -> bool {
    let Some(folder) = rfd::FileDialog::new().set_title("Add a folder").pick_folder() else { return false };
    let state = app.state::<Mutex<Island>>();
    let mut island = lock(&state);
    let folders = island.saved.folders.get_or_insert_default();
    folders.retain(|f| *f != folder);
    folders.insert(0, folder);
    island.save();
    true
}

/// Only ever opens folders, never a program.
#[tauri::command]
fn open_folder(island: Shared, index: usize) -> bool {
    let folder = lock(&island).saved.folders.as_ref().and_then(|f| f.get(index)).cloned();
    folder.is_some_and(|f| f.is_dir() && win::open_folder(&f))
}

#[tauri::command]
fn remove_folder(island: Shared, index: usize) {
    let mut island = lock(&island);
    if let Some(folders) = island.saved.folders.as_mut().filter(|f| index < f.len()) {
        folders.remove(index);
        island.save();
    }
}

/// When off, clicks reach the window below.
#[tauri::command]
fn set_interactive(window: WebviewWindow, on: bool) {
    let _ = window.set_ignore_cursor_events(!on);
}

#[tauri::command]
fn focus(window: WebviewWindow, island: Shared) {
    let current = win::foreground();
    if hwnd(&window) != Some(current) {
        lock(&island).previous_window = current.0 as usize;
    }
    let _ = window.set_focus();
}

/// Gives the keyboard back to the app that had it before the shortcut.
#[tauri::command]
fn blur(window: WebviewWindow, island: Shared) {
    let previous = std::mem::take(&mut lock(&island).previous_window);
    if previous != 0 && hwnd(&window) == Some(win::foreground()) {
        win::set_foreground(HWND(previous as *mut _));
    }
}

/// `x` is where the page was pressed; the mouse may have moved on since.
#[tauri::command]
fn drag_start(window: WebviewWindow, island: Shared, x: f64) {
    let Some(hwnd) = hwnd(&window) else { return };
    let Some(b) = win::bounds(hwnd) else { return };
    let mut island = lock(&island);
    island.drag = Some((b.left + (x * win::scale(hwnd)).round() as i32, island.saved.position));
}

#[tauri::command]
fn drag_move(window: WebviewWindow, island: Shared) {
    let mut island = lock(&island);
    let (Some((from, position)), Some(hwnd)) = (island.drag, hwnd(&window)) else { return };
    let screen = win::screen();
    let room = f64::from(screen.right - screen.left) - WIDTH * win::scale(hwnd);
    if room > 0.0 {
        island.saved.position = (position + f64::from(win::cursor().x - from) / room).clamp(0.0, 1.0);
        island.place(hwnd);
    }
}

#[tauri::command]
fn drag_end(island: Shared) {
    let mut island = lock(&island);
    island.drag = None;
    island.save();
}

const NEAR: i32 = 150;

/// The page has finished starting or drawing. Asking anew makes the web engine give back
/// what it needed for that.
#[tauri::command]
fn rest(window: WebviewWindow) {
    use_little_memory(&window, false);
    use_little_memory(&window, true);
    let Some(area) = hwnd(&window).and_then(win::bounds) else { return };
    let _ = window.with_webview(move |webview| {
        let mut own = vec![std::process::id()];
        // SAFETY: plain questions to the web engine, on the thread it belongs to.
        // Older engines cannot answer; then only the app's own memory is given back.
        let _ = unsafe { engine_processes(&webview, &mut own) };
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(600)); // the engine tidies up first
            // The mouse has come back: now it has to react at once, so leave it for next time.
            let p = win::cursor();
            let near = p.x >= area.left - NEAR && p.x < area.right + NEAR && p.y < area.bottom + NEAR;
            if !near {
                win::give_memory_back(&own);
            }
        });
    });
}

unsafe fn engine_processes(webview: &tauri::webview::PlatformWebview, found: &mut Vec<u32>) -> windows::core::Result<()> {
    let list = webview.environment().cast::<ICoreWebView2Environment8>()?.GetProcessInfos()?;
    let mut count = 0;
    list.Count(&mut count)?;
    for i in 0..count {
        let mut id = 0;
        list.GetValueAtIndex(i)?.ProcessId(&mut id)?;
        found.push(id as u32);
    }
    Ok(())
}

/// Asks the web engine to give back memory while the island is closed.
fn use_little_memory(window: &WebviewWindow, little: bool) {
    let _ = window.with_webview(move |webview| {
        let level = if little { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL };
        // Older engines do not have this; then nothing changes.
        let _ = unsafe { webview.controller().CoreWebView2().and_then(|w| w.cast::<ICoreWebView2_19>()).and_then(|w| w.SetMemoryUsageTargetLevel(level)) };
    });
}

// ---------- Dewdrop ----------

/// The clipboard list only keeps what the person copies, not what Dewdrop pastes.
pub fn remember_own_copy(app: &AppHandle, text: &str) {
    lock(&app.state::<Mutex<Island>>()).own_copy = Some(text.to_owned());
}

fn choice(app: &AppHandle) -> Choice {
    let state = app.state::<Mutex<Island>>();
    let saved = &lock(&state).saved;
    Choice { key: saved.key.clone(), style: saved.style.clone(), target: saved.target.clone(), aloud: saved.aloud }
}

/// `text` is what was typed; without it Dewdrop listens.
#[tauri::command]
fn dew_start(app: AppHandle, text: Option<String>) {
    let text = text.map(|t| t.chars().take(20_000).collect());
    Dewdrop::start(&app, text, choice(&app));
}

#[tauri::command]
fn dew_order(dewdrop: State<Dewdrop>, order: &str, text: String) {
    dewdrop.order(match order {
        "enter" => Order::Enter,
        "change" => Order::Change(text),
        "speak" => Order::Speak,
        "done" => Order::Done,
        _ => Order::Cancel,
    });
}

/// How big the island is while it listens or asks, so clicks reach its buttons.
#[tauri::command]
fn dew_zone(dewdrop: State<Dewdrop>, width: f64, height: f64) {
    *dewdrop.zone.lock().unwrap_or_else(|e| e.into_inner()) = (width.clamp(0.0, WIDTH), height.clamp(0.0, HEIGHT));
}

#[tauri::command]
fn dew_choose(island: Shared, style: String, target: String, aloud: bool) {
    let mut island = lock(&island);
    (island.saved.style, island.saved.target, island.saved.aloud) = (style.chars().take(20).collect(), target.chars().take(20).collect(), aloud);
    island.save();
}

/// Saves the key if Google accepts it. Returns what is wrong, or nothing.
#[tauri::command(async)]
fn dew_key(app: AppHandle, key: String) -> String {
    let key = key.trim().to_owned();
    if !key.is_empty() {
        let problem = dewdrop::check_key(&key);
        if !problem.is_empty() {
            return problem;
        }
    }
    let state = app.state::<Mutex<Island>>();
    let mut island = lock(&state);
    island.saved.key = key;
    island.save();
    String::new()
}

#[tauri::command]
fn dew_key_page() {
    win::open_page("https://aistudio.google.com/apikey");
}

fn wait_for_name(app: &AppHandle, on: bool) {
    let events = lock(&app.state::<Mutex<Island>>()).events.clone();
    app.state::<Dewdrop>().wait_for_name(on, move || {
        let _ = events.send(Event::Voice);
    });
}

/// Returns what is wrong, or nothing.
#[tauri::command(async)]
fn dew_wake(app: AppHandle, on: bool) -> &'static str {
    if on && !speech::can_hear_name() {
        return "Windows has no English speech on this PC";
    }
    wait_for_name(&app, on);
    let state = app.state::<Mutex<Island>>();
    let mut island = lock(&state);
    island.saved.wake = on;
    island.save();
    ""
}

// ---------- News from Windows ----------

fn on_event(app: &AppHandle, event: Event) {
    let Some(window) = app.get_webview_window("island") else { return };
    let Some(hwnd) = hwnd(&window) else { return };
    let state = app.state::<Mutex<Island>>();
    let mut island = lock(&state);
    match event {
        Event::Clipboard => match win::read_clipboard(MAX_CHARS) {
            Ok(Some(text)) => {
                let own = island.own_copy.take().is_some_and(|t| t == text);
                if !own && !island.paused && island.history.add(text) {
                    let _ = window.emit("copied", ());
                }
            }
            Ok(None) => {}
            Err(err) => eprintln!("Clipboard is busy: {err}"),
        },
        Event::Hotkey => {
            island.hidden_by_fullscreen = false;
            if island.closed {
                island.set_closed(&window, hwnd, false);
            } else {
                island.update_visibility(hwnd);
            }
            let _ = window.emit("toggle", ());
        }
        Event::Voice => {
            island.hidden_by_fullscreen = false;
            island.update_visibility(hwnd);
            drop(island); // starting needs it too
            if app.state::<Dewdrop>().busy() {
                app.state::<Dewdrop>().order(Order::Speak);
            } else {
                Dewdrop::start(app, None, choice(app));
            }
        }
        Event::Layout => {
            island.layout(hwnd);
            let _ = window.emit("desktop", ());
        }
        Event::Fullscreen(on) => {
            island.hidden_by_fullscreen = on;
            island.update_visibility(hwnd);
        }
        Event::ShellRestarted => {
            island.strip.forget();
            island.layout(hwnd);
        }
        Event::Open(_) => {} // handled by `watch`
        Event::Show => island.set_closed(&window, hwnd, false),
        Event::Quit => app.exit(0),
    }
}

/// The open panel in real pixels.
fn panel_zone(hwnd: HWND) -> RECT {
    let scale = win::scale(hwnd);
    let b = win::bounds(hwnd).unwrap_or_default();
    let half = (PANEL.0 * scale / 2.0) as i32;
    let middle = (b.left + b.right) / 2;
    RECT { left: middle - half, right: middle + half, top: b.top, bottom: b.top + (PANEL.1 * scale) as i32 }
}

/// Passes events to the main thread, and between them tells the page where the
/// mouse is. Clicks pass through the window, so it gets no mouse events itself.
fn watch(window: WebviewWindow, hwnd: usize, events: Receiver<Event>) {
    let hwnd = HWND(hwnd as *mut _);
    let app = window.app_handle().clone();
    let tick = Duration::from_millis(50);
    // Looks often while the mouse is near, so a quick press is not missed.
    let near_tick = Duration::from_millis(10);
    const COVER_CHECK: Duration = Duration::from_millis(120);
    let mut last_sent = (0, 0, Instant::now());
    let mut next = Instant::now() + tick;
    let mut was_inside = false;
    let mut read_at: Option<Instant> = None;
    let aside = app.state::<Aside>();
    let mut is_open = false;
    let mut cover_at = Instant::now();
    let mut covered = false;
    let mut catching = false; // the mouse is on the closed island, which takes its clicks
    let mut front = HWND::default();
    let send = |event| {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || on_event(&handle, event));
    };
    loop {
        let wake = read_at.map_or(next, |at| at.min(next));
        match events.recv_timeout(wake.saturating_duration_since(Instant::now())) {
            Ok(Event::Clipboard) => read_at = Some(Instant::now() + CLIPBOARD_QUIET),
            Ok(Event::Open(open)) => is_open = open,
            Ok(event) => send(event),
            Err(RecvTimeoutError::Disconnected) => return,
            Err(RecvTimeoutError::Timeout) => {}
        }
        if read_at.is_some_and(|at| at <= Instant::now()) {
            read_at = None;
            send(Event::Clipboard);
        }
        if Instant::now() < next {
            continue;
        }
        next = Instant::now() + tick;
        dewdrop::notice_front(&app, &mut front);
        let Some(b) = win::bounds(hwnd) else { continue };
        // The island slides up while another window is behind it, so tabs stay visible.
        // Nothing is known while windows are out of the way, because they will come back.
        if !is_open && !aside.busy() && cover_at <= Instant::now() {
            cover_at = Instant::now() + COVER_CHECK;
            let px = |v: f64| (v * win::scale(hwnd)).round() as i32;
            let middle = (b.left + b.right) / 2;
            let area = RECT { left: middle - px(54.0), right: middle + px(54.0), top: b.top + px(14.0), bottom: b.top + px(37.0) };
            covered = win::covers(area);
            let _ = window.emit("covered", (covered,));
        }
        let p = win::cursor();
        let inside = p.x >= b.left && p.x < b.right && p.y >= b.top && p.y < b.bottom;
        if p.x >= b.left - NEAR && p.x < b.right + NEAR && p.y < b.bottom + NEAR {
            next = Instant::now() + near_tick;
        }
        // The page decides this too, but after a rest it needs a moment to wake up. A quick
        // press would fall through to what is behind, so it is caught here at once.
        if is_open {
            catching = true; // until it is closed again
        } else {
            let hidden = covered || {
                let state = app.state::<Mutex<Island>>();
                let island = lock(&state);
                island.closed || island.saved.auto_hide
            };
            let zone = *app.state::<Dewdrop>().zone.lock().unwrap_or_else(|e| e.into_inner());
            let (half, height) = if zone.0 > 0.0 { (zone.0 / 2.0, zone.1) } else if hidden { (33.0, 12.0) } else { (52.0, 44.0) };
            let px = |v: f64| (v * win::scale(hwnd)).round() as i32;
            let on = (p.x - (b.left + b.right) / 2).abs() < px(half) && p.y >= b.top && p.y < b.top + px(height);
            // Never let go in the middle of a drag.
            if on != catching && (on || !win::pressed()) {
                catching = on;
                let _ = window.set_ignore_cursor_events(!on);
            }
        }
        // The island can change under a mouse that is still, so repeat now and then.
        // While the panel is open the page only needs to know when the mouse has left it.
        let changed = last_sent.2.elapsed() >= tick || (!is_open && (p.x, p.y) != (last_sent.0, last_sent.1));
        if inside && changed {
            last_sent = (p.x, p.y, Instant::now());
            let scale = win::scale(hwnd);
            let _ = window.emit("cursor", (f64::from(p.x - b.left) / scale, f64::from(p.y - b.top) / scale));
        } else if !inside && was_inside {
            let _ = window.emit("cursor", ());
        }
        was_inside = inside;
    }
}

fn create_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = Menu::with_items(app, &[
        &MenuItem::with_id(app, "show", "Open or close", true, None::<&str>)?,
        &PredefinedMenuItem::separator(app)?,
        &MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?,
    ])?;
    let mut tray = TrayIconBuilder::new().tooltip("Dewdrop Island").menu(&menu).show_menu_on_left_click(false).on_menu_event(|app, event| {
        if event.id() == "quit" {
            return app.exit(0);
        }
        let Some(hwnd) = app.get_webview_window("island").as_ref().and_then(hwnd) else { return };
        let state = app.state::<Mutex<Island>>();
        let mut island = lock(&state);
        if event.id() == "show" {
            let closed = !island.closed;
            island.set_closed(app, hwnd, closed);
        }
    });
    tray = tray.on_tray_icon_event(|tray, event| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
            on_event(tray.app_handle(), Event::Show);
        }
    });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// The island's page needs no internet, so no address can be looked up. Its small window
/// needs no graphics card either, and that software would take a lot of memory. The
/// first option is what Tauri normally passes.
const BROWSER: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --host-resolver-rules=\"MAP * ~NOTFOUND\" --disable-background-networking --enable-features=NetworkServiceInProcess2 --disable-gpu --disable-software-rasterizer";

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let (sender, events) = channel();
    let folder = app.path().app_data_dir()?;
    fs::create_dir_all(&folder)?;
    let mut island = Island::load(folder.join("island.dat"), sender.clone());
    let paths = app.path();
    island.saved.folders.get_or_insert_with(|| {
        [paths.desktop_dir(), paths.document_dir(), paths.download_dir()].into_iter().flatten().collect()
    });
    win::start_splash(island.saved.position, WIDTH);
    let home = app.path().home_dir()?;
    let mut usage = Usage::new(&home);
    usage.claude_limits = island.saved.limits.clone();
    app.manage(Mutex::new(usage));
    app.manage(Mutex::new(island));
    app.manage(Chat::new(&folder, &home));
    app.manage(Dewdrop::default());

    let window = WebviewWindowBuilder::new(app, "island", WebviewUrl::default())
        .title("Dewdrop Island")
        .inner_size(WIDTH, HEIGHT)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .initialization_script(include_str!("bridge.js"))
        .additional_browser_args(BROWSER)
        .on_navigation(|url| url.host_str() == Some("tauri.localhost"))
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .build()?;
    window.set_ignore_cursor_events(true)?;

    let hwnd = window.hwnd()?;
    win::watch(hwnd, sender)?;
    lock(&app.state::<Mutex<Island>>()).layout(hwnd);
    let address = hwnd.0 as usize;
    app.manage(Aside::new(move || panel_zone(HWND(address as *mut _))));
    thread::spawn(move || watch(window, address, events));
    create_tray(app.handle())?;
    if lock(&app.state::<Mutex<Island>>()).saved.wake {
        wait_for_name(app.handle(), true);
    }
    Ok(())
}

pub fn run() {
    // For the build's test: Dewdrop.exe --hear file.wav
    if let [_, option, file] = &std::env::args().collect::<Vec<_>>()[..] {
        if option == "--hear" {
            let heard = speech::count_names(file);
            let _ = fs::write(format!("{file}.txt"), format!("{heard:?}"));
            return;
        }
    }
    if !win::first_copy() {
        return;
    }
    let app = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            set_keep_clear, set_move_aside, set_power, set_pace, usage, media, panel_open, centre, folders, add_folder, open_folder, remove_folder,
            state, search, copy, pin, remove, clear, pause, save_note, set_interactive, focus, blur, drag_start, drag_move, drag_end,
            set_auto_hide, set_startup, set_hidden, glass, chat_ready, ask, stop_chat, check_limits, copy_text, open_claude, rest,
            dew_start, dew_order, dew_zone, dew_choose, dew_key, dew_key_page, dew_wake
        ])
        // Closing leaves the small notch. "Quit" is in the menu of its icon near the clock.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if let Ok(hwnd) = window.hwnd() {
                    lock(&window.state::<Mutex<Island>>()).set_closed(window, hwnd, true);
                }
            }
        })
        .setup(setup)
        .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(|app, event| {
            if let RunEvent::ExitRequested { .. } = event {
                if let Some(hwnd) = app.get_webview_window("island").as_ref().and_then(hwnd) {
                    lock(&app.state::<Mutex<Island>>()).strip.release(hwnd);
                }
                app.state::<Aside>().end();
                app.state::<Chat>().stop();
            }
        }),
        Err(err) => win::error_box(&format!("The island could not start.\n\n{err}")),
    }
}
