//! Turns a rough wish into a clear prompt: what is asked of the AI, and what its answer
//! means. The same rules as `web/app/engine.js` and `web/app/voice.js`.

use serde::Serialize;
use serde_json::{json, Value};

pub const RULES: &str = include_str!("../../web/app/enhancer.txt");
/// The next one is tried if one is busy.
pub const MODELS: [&str; 3] = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite"];
const TARGETS: [(&str, &str, &str); 6] = [
    ("chatgpt", "ChatGPT", "https://chatgpt.com/"),
    ("claude", "Claude", "https://claude.ai/new"),
    ("gemini", "Gemini", "https://gemini.google.com/app"),
    ("perplexity", "Perplexity", "https://www.perplexity.ai/"),
    ("copilot", "Copilot", "https://copilot.microsoft.com/"),
    ("deepseek", "DeepSeek", "https://chat.deepseek.com/"),
];

/// The name and the page of a known AI. Nothing else is ever opened.
pub fn page_of(target: &str) -> Option<(&'static str, &'static str)> {
    TARGETS.iter().find(|t| t.0 == target).map(|t| (t.1, t.2))
}

/// The short key of a known AI.
pub fn key_of(name: &str) -> Option<&'static str> {
    TARGETS.iter().find(|t| t.1 == name).map(|t| t.0)
}

/// True if a window with this title shows this AI. The name has to stand alone between
/// dashes, so an article about ChatGPT does not count.
pub fn belongs_to(title: &str, target: &str) -> bool {
    let Some((name, _)) = page_of(target) else { return false };
    title.replace(['–', '—', '|', '·'], "-").split(" - ").any(|part| {
        let part = part.trim().trim_start_matches("Google ").trim_start_matches("Microsoft ");
        part == name
    })
}

pub enum Input {
    Text(String),
    Sound(Vec<u8>), // a WAV file
}

pub struct Wish<'a> {
    pub input: &'a Input,
    pub style: &'a str,
    pub target: &'a str, // empty: the window that was in front
    pub current: Option<&'a str>,
}

fn about(wish: &Wish) -> String {
    let mut lines = vec![format!("Style: {}", wish.style), format!("Chosen AI: {}", page_of(wish.target).map_or("none", |t| t.0))];
    if let Some(current) = wish.current {
        lines.push(format!("Current prompt:\n<current>\n{current}\n</current>"));
    }
    lines.push(match wish.input {
        Input::Sound(_) => "What the person said is in the recording.".to_owned(),
        Input::Text(text) => format!("What the person typed:\n<typed>\n{text}\n</typed>"),
    });
    lines.join("\n\n")
}

pub fn gemini_request(wish: &Wish) -> Value {
    let mut parts = vec![json!({ "text": about(wish) })];
    if let Input::Sound(sound) = wish.input {
        parts.push(json!({ "inlineData": { "mimeType": "audio/wav", "data": base64(sound) } }));
    }
    let mut targets: Vec<&str> = TARGETS.iter().map(|t| t.0).collect();
    targets.push("here");
    let text = json!({ "type": "STRING" });
    json!({
        "systemInstruction": { "parts": [{ "text": RULES }] },
        "contents": [{ "role": "user", "parts": parts }],
        "generationConfig": {
            "temperature": 0.4,
            "responseMimeType": "application/json",
            "responseSchema": {
                "type": "OBJECT",
                "properties": {
                    "heard": text, "prompt": text,
                    "target": { "type": "STRING", "enum": targets },
                    "action": { "type": "STRING", "enum": ["prompt", "send", "cancel", "nothing"] },
                },
                "required": ["heard", "target", "action", "prompt"],
                "propertyOrdering": ["heard", "target", "action", "prompt"],
            },
        },
    })
}

/// For Claude Code, which has no fixed answer form.
pub fn claude_prompt(wish: &Wish) -> String {
    format!("{}\n\nAnswer with only one JSON object with the keys heard, target, action and prompt.", about(wish))
}

#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Action {
    Prompt,
    Send,
    Cancel,
    Nothing,
}

#[derive(Debug, PartialEq)]
pub struct Answer {
    pub action: Action,
    pub prompt: String,
    pub heard: String,
    pub target: Option<&'static str>,
}

const UNREADABLE: &str = "The AI gave an unreadable answer. Try again.";

/// Reads Gemini's reply. Never trusts it to have the right form.
pub fn understand(reply: &[u8], has_current: bool) -> Result<Answer, String> {
    let reply: Value = serde_json::from_slice(reply).map_err(|_| UNREADABLE)?;
    let parts = reply["candidates"][0]["content"]["parts"].as_array().ok_or(UNREADABLE)?;
    let text: String = parts.iter().filter(|p| p["thought"] != true).filter_map(|p| p["text"].as_str()).collect();
    understand_text(&text, has_current)
}

pub fn understand_text(text: &str, has_current: bool) -> Result<Answer, String> {
    let json = text.find('{').zip(text.rfind('}')).filter(|(from, to)| from < to).map(|(from, to)| &text[from..=to]).ok_or(UNREADABLE)?;
    let said: Value = serde_json::from_str(json).map_err(|_| UNREADABLE)?;
    let words = |key: &str| said[key].as_str().unwrap_or_default().trim().to_owned();
    let prompt = words("prompt");
    // Yes and no only count when there is a prompt to say yes or no to.
    let action = match said["action"].as_str() {
        Some("send") if has_current => Action::Send,
        Some("cancel") if has_current => Action::Cancel,
        Some("nothing") => Action::Nothing,
        _ if prompt.is_empty() => Action::Nothing,
        _ => Action::Prompt,
    };
    let target = said["target"].as_str().and_then(|t| TARGETS.iter().find(|known| known.0 == t)).map(|t| t.0);
    Ok(Answer { action, prompt, heard: words("heard"), target })
}

pub fn explain(status: u32, reply: &[u8]) -> &'static str {
    if String::from_utf8_lossy(reply).contains("API_KEY_INVALID") || status == 401 || status == 403 {
        return "Google does not accept this key. Check it in Settings.";
    }
    match status {
        429 => "Your free Gemini limit is used up for now. Wait a minute.",
        500.. => "Gemini is busy. Try again in a moment.",
        _ => "Gemini could not do this. Try again.",
    }
}

/// A terminal would run every line of a pasted text, so there it gets only one.
pub fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn base64(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for three in bytes.chunks(3) {
        let n = u32::from_be_bytes([0, three[0], *three.get(1).unwrap_or(&0), *three.get(2).unwrap_or(&0)]);
        for i in 0..4 {
            out.push(if i <= three.len() { LETTERS[(n >> (18 - 6 * i)) as usize & 63] as char } else { '=' });
        }
    }
    out
}

// ---------- Listening ----------

pub const RATE: u32 = 16_000;
const LONGEST: f32 = 60.0; // seconds
const QUIET: f32 = 1.4; // seconds of silence that end it

/// Decides from the loudness when somebody has finished talking.
pub struct Ears {
    samples: Vec<i16>,
    room: f32, // how loud it is without talking
    silent: f32,
    patience: f32, // seconds to wait for the first word
    pub heard: bool,
}

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
pub struct Sound {
    pub level: f32, // 0 to 1, for the picture
    pub over: bool,
}

impl Ears {
    pub fn new(patience: f32) -> Self {
        Self { samples: vec![], room: 0.01, silent: 0.0, patience, heard: false }
    }

    pub fn listen(&mut self, new: &[i16]) -> Sound {
        if new.is_empty() {
            return Sound { level: 0.0, over: false };
        }
        self.samples.extend_from_slice(new);
        let sum: f32 = new.iter().map(|&v| (f32::from(v) / 32768.0).powi(2)).sum();
        let loud = (sum / new.len() as f32).sqrt();
        if !self.heard {
            self.room = (self.room * 0.9 + loud * 0.1).min(0.03);
        }
        if loud > (self.room * 2.2).max(0.012) {
            self.heard = true;
            self.silent = 0.0;
        } else {
            self.silent += new.len() as f32 / RATE as f32;
        }
        let length = self.samples.len() as f32 / RATE as f32;
        let over = if self.heard { self.silent > QUIET || length > LONGEST } else { length > self.patience };
        Sound { level: (loud * 7.0).min(1.0), over }
    }

    /// The recording, or None if nobody said anything.
    pub fn recording(&self) -> Option<Vec<u8>> {
        self.heard.then(|| wav(&self.samples))
    }
}

pub fn wav(samples: &[i16]) -> Vec<u8> {
    let size = samples.len() as u32 * 2;
    let mut file = Vec::with_capacity(44 + size as usize);
    file.extend_from_slice(b"RIFF");
    file.extend_from_slice(&(36 + size).to_le_bytes());
    file.extend_from_slice(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    file.extend_from_slice(&RATE.to_le_bytes());
    file.extend_from_slice(&(RATE * 2).to_le_bytes());
    file.extend_from_slice(b"\x02\0\x10\0data");
    file.extend_from_slice(&size.to_le_bytes());
    file.extend(samples.iter().flat_map(|v| v.to_le_bytes()));
    file
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reply(answer: Value) -> Vec<u8> {
        json!({ "candidates": [{ "content": { "parts": [{ "text": "hm", "thought": true }, { "text": answer.to_string() }] } }] }).to_string().into_bytes()
    }

    #[test]
    fn yes_and_no_need_a_prompt() {
        let yes = reply(json!({ "heard": "yes", "target": "here", "action": "send", "prompt": "" }));
        assert_eq!(understand(&yes, true).unwrap().action, Action::Send);
        assert_eq!(understand(&yes, false).unwrap().action, Action::Nothing);
        let odd = understand(&reply(json!({ "action": "delete files", "target": "evil", "prompt": " x " })), true).unwrap();
        assert_eq!((odd.action, odd.target, odd.prompt.as_str()), (Action::Prompt, None, "x"));
        assert!(understand(b"{}", true).is_err() && understand(b"no", true).is_err());
        let chatty = understand_text("Sure:\n```json\n{\"action\":\"prompt\",\"prompt\":\"a\",\"target\":\"claude\"}\n```", false).unwrap();
        assert_eq!((chatty.action, chatty.target), (Action::Prompt, Some("claude")));
    }

    #[test]
    fn asks_with_everything_it_knows() {
        let text = Input::Text("shorter".into());
        let asked = gemini_request(&Wish { input: &text, style: "code", target: "claude", current: Some("Old one") }).to_string();
        for part in ["You are Dewdrop", "shorter", "Style: code", "Chosen AI: Claude", "Old one"] {
            assert!(asked.contains(part), "{part}");
        }
        let sound = Input::Sound(vec![1, 2]);
        let asked = gemini_request(&Wish { input: &sound, style: "auto", target: "", current: None });
        assert_eq!(asked["contents"][0]["parts"][1]["inlineData"]["data"], "AQI=");
        assert_eq!((base64(b"Man"), base64(b"M"), base64(b"")), ("TWFu".into(), "TQ==".into(), String::new()));
    }

    #[test]
    fn finds_the_right_window() {
        assert!(belongs_to("ChatGPT - Google Chrome", "chatgpt"));
        assert!(belongs_to("Gym plan - Claude — Mozilla Firefox", "claude"));
        assert!(belongs_to("Google Gemini", "gemini"));
        assert!(!belongs_to("Is ChatGPT any good? - News - Google Chrome", "chatgpt"));
        assert!(!belongs_to("ChatGPT", "") && page_of("https://evil.example").is_none());
    }

    #[test]
    fn stops_when_the_talking_stops() {
        let tone = |loud: f32| -> Vec<i16> { (0..1600).map(|i| ((i as f32 * 0.3).sin() * loud * 32767.0) as i16).collect() };
        let mut ears = Ears::new(3.0);
        for _ in 0..10 { assert!(!ears.listen(&tone(0.003)).over); }
        for _ in 0..20 { assert!(!ears.listen(&tone(0.2)).over); }
        let mut waited = 0;
        while !ears.listen(&tone(0.003)).over { waited += 1; }
        assert!((13..=15).contains(&waited), "{waited}");
        let file = ears.recording().unwrap();
        assert_eq!(file.len(), 44 + (30 + waited + 1) * 3200);
        assert_eq!((&file[..4], &file[36..40]), (&b"RIFF"[..], &b"data"[..]));
        let mut nobody = Ears::new(1.0);
        while !nobody.listen(&tone(0.003)).over {}
        assert!(nobody.recording().is_none());
    }
}
