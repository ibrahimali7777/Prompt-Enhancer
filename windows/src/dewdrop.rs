//! Joins the conversation in `talk.rs` to this PC: microphone, Gemini or Claude Code, the
//! clipboard, and `hands.rs`.

use crate::hands::{self, Place};
use crate::{speech, web, win};
use island_core::{claude_prompt, explain, gemini_request, talk, understand, understand_text, Answer, Chat, Heard, Input, Order, Step, Wish, MAX_CHARS, MODELS, RULES};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use windows::Win32::Foundation::HWND;

#[derive(Default)]
pub struct Dewdrop {
    orders: Mutex<Option<Sender<Order>>>, // while a conversation is going on
    /// The window that was last in front, other than this app.
    pub last_front: AtomicUsize,
    pub waiting: Mutex<Arc<AtomicBool>>, // for the name
    /// How wide and high the island is while it asks, in page pixels. 0: normal.
    pub zone: Mutex<(f64, f64)>,
}

fn open<T>(lock: &Mutex<T>) -> MutexGuard<'_, T> {
    lock.lock().unwrap_or_else(|e| e.into_inner())
}

/// What the person has chosen.
pub struct Choice {
    pub key: String,
    pub style: String,
    pub target: String, // empty: where they were writing
    pub aloud: bool,
}

impl Dewdrop {
    pub fn busy(&self) -> bool {
        open(&self.orders).is_some()
    }

    pub fn order(&self, order: Order) {
        if let Some(orders) = &*open(&self.orders) {
            let _ = orders.send(order);
        }
    }

    pub fn start(app: &AppHandle, typed: Option<String>, choice: Choice) {
        let state = app.state::<Dewdrop>();
        let (sender, orders) = channel();
        {
            let mut current = open(&state.orders);
            if current.is_some() {
                return;
            }
            *current = Some(sender);
        }
        let app = app.clone();
        std::thread::spawn(move || {
            let mut session = Session { app: app.clone(), orders, choice, place: None };
            talk(&mut session, typed);
        });
    }

    /// Switches listening for "Hey Dewdrop" on or off.
    pub fn wait_for_name(&self, on: bool, heard: impl Fn() + Send + 'static) {
        let mut waiting = open(&self.waiting);
        waiting.store(false, Ordering::Relaxed);
        *waiting = Arc::new(AtomicBool::new(on));
        if on {
            speech::start_waiting(waiting.clone(), heard);
        }
    }
}

/// Returns what is wrong with the key, or nothing.
pub fn check_key(key: &str) -> String {
    match web::gemini("/v1beta/models?pageSize=1", key, None) {
        Ok((200, _)) => String::new(),
        Ok((status, answer)) => explain(status, &answer).to_owned(),
        Err(problem) => problem,
    }
}

struct Session {
    app: AppHandle,
    orders: Receiver<Order>,
    choice: Choice,
    place: Option<Place>,
}

impl Session {
    fn clipboard(&self, text: &str) -> bool {
        let Some(window) = self.app.get_webview_window("island").and_then(|w| w.hwnd().ok()) else { return false };
        crate::app::remember_own_copy(&self.app, text);
        win::write_clipboard(window, text).is_ok()
    }
}

impl island_core::World for Session {
    fn listen(&mut self) -> Heard {
        let patience = if self.place.is_some() { 9.0 } else { 6.0 };
        let mut last = 0.0f32;
        let level = |level: f32| {
            if (level - last).abs() > 0.02 {
                last = level;
                let _ = self.app.emit("voice", (level,));
            }
        };
        match speech::listen(patience, level, || self.orders.try_recv().ok()) {
            Ok(heard) => heard,
            Err(problem) => {
                self.tell(Step::Problem { text: problem });
                if self.place.is_some() { Heard::Nothing } else { Heard::Order(Order::Cancel) }
            }
        }
    }

    fn wait(&mut self) -> Order {
        self.orders.recv().unwrap_or(Order::Cancel)
    }

    fn think(&mut self, input: &Input, current: Option<&str>) -> Result<Answer, String> {
        let wish = Wish { input, style: &self.choice.style, target: &self.choice.target, current };
        if self.choice.key.is_empty() {
            if let Input::Sound(_) = input {
                return Err("Speaking needs a free Gemini key. Add it in Settings.".into());
            }
            let answer = self.app.state::<Chat>().once(RULES, claude_prompt(&wish))?;
            return understand_text(&answer, current.is_some());
        }
        let body = gemini_request(&wish).to_string();
        let mut problem = String::new();
        for model in MODELS {
            let (status, answer) = web::gemini(&format!("/v1beta/models/{model}:generateContent"), &self.choice.key, Some(body.as_bytes()))?;
            if status == 200 {
                return understand(&answer, current.is_some());
            }
            problem = explain(status, &answer).to_owned();
            if ![404, 429, 500, 503].contains(&status) {
                break;
            }
        }
        Err(problem)
    }

    fn interrupted(&mut self) -> Option<Order> {
        self.orders.try_iter().last()
    }

    fn paste(&mut self, target: Option<&'static str>, prompt: &str) -> Result<String, String> {
        let chosen = target.or_else(|| island_core::page_of(&self.choice.target).and_then(|(name, _)| island_core::key_of(name)));
        let last = self.app.state::<Dewdrop>().last_front.load(Ordering::Relaxed);
        // A second version goes to the same place as the first.
        let place = match self.place.take() {
            Some(place) if target.is_none() => place,
            _ => hands::find(chosen, last)?,
        };
        let before = win::read_clipboard(MAX_CHARS).ok().flatten();
        let words = place.words_for(prompt);
        if !self.clipboard(&words) || !place.paste() {
            return Err("Could not paste. The prompt is copied, so press Ctrl+V there.".into());
        }
        std::thread::sleep(Duration::from_millis(450)); // the app reads the clipboard now
        if let Some(before) = before {
            self.clipboard(&before);
        }
        let name = place.name.clone();
        self.place = Some(place);
        Ok(name)
    }

    fn take_back(&mut self) {
        if let Some(place) = &self.place {
            place.take_back();
        }
    }

    fn press_enter(&mut self) -> Result<(), String> {
        self.place.as_ref().map_or(Err("Nothing was pasted.".into()), Place::press_enter)
    }

    fn ask_aloud(&mut self) {
        if self.choice.aloud {
            speech::say("Is this okay?");
        }
    }

    fn tell(&mut self, step: Step) {
        if matches!(step, Step::Sent | Step::Cancelled) || (matches!(step, Step::Problem { .. }) && self.place.is_none()) {
            *open(&self.app.state::<Dewdrop>().orders) = None; // ready for the next one
        }
        let _ = self.app.emit("dewdrop", (step,));
    }
}

/// Remembers which window the person is using, so "here" means that one.
pub fn notice_front(app: &AppHandle, last: &mut HWND) {
    let front = win::foreground();
    if front != *last {
        *last = front;
        if hands::can_take_words(front) {
            app.state::<Dewdrop>().last_front.store(front.0 as usize, Ordering::Relaxed);
        }
    }
}
