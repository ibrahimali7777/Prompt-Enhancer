//! Everything that needs no Windows code. This file: the clipboard history.

mod chat;
mod enhance;
mod talk;
mod usage;

use serde::Serialize;
pub use chat::{Chat, Reply};
pub use enhance::{belongs_to, claude_prompt, explain, gemini_request, key_of, one_line, page_of, understand, understand_text, wav, Action, Answer, Ears, Input, Wish, MODELS, RULES};
pub use talk::{talk, Heard, Order, Step, World};
pub use usage::{Limit, Tool, Usage};

pub const MAX_ITEMS: usize = 100; // unpinned items kept
pub const MAX_CHARS: usize = 1_000_000; // bigger copies are ignored
pub const PREVIEW_CHARS: usize = 200;

pub struct Item {
    pub id: u32,
    pub text: String,
    pub pinned: bool,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Preview {
    pub id: u32,
    pub pinned: bool,
    pub preview: String,
}

#[derive(Default)]
pub struct History {
    items: Vec<Item>, // newest first
    last_id: u32,
}

impl History {
    pub fn new(pinned: Vec<String>) -> Self {
        let mut history = Self::default();
        for text in pinned {
            let id = history.next_id();
            history.items.push(Item { id, text, pinned: true });
        }
        history
    }

    fn next_id(&mut self) -> u32 {
        self.last_id += 1;
        self.last_id
    }

    /// Adds text, or moves it to the front if already known. Returns true if stored.
    pub fn add(&mut self, text: String) -> bool {
        // The byte length is never below the character count, so counting is rarely needed.
        let too_long = text.len() > MAX_CHARS && text.encode_utf16().count() > MAX_CHARS;
        if too_long || text.trim().is_empty() {
            return false;
        }
        let item = match self.items.iter().position(|i| i.text == text) {
            Some(at) => self.items.remove(at),
            None => Item { id: self.next_id(), text, pinned: false },
        };
        self.items.insert(0, item);
        let mut unpinned = 0;
        self.items.retain(|i| {
            unpinned += usize::from(!i.pinned);
            i.pinned || unpinned <= MAX_ITEMS
        });
        true
    }

    pub fn text(&self, id: u32) -> Option<&str> {
        self.items.iter().find(|i| i.id == id).map(|i| i.text.as_str())
    }

    pub fn newest(&self) -> Option<&str> {
        self.items.first().map(|i| i.text.as_str())
    }

    pub fn toggle_pin(&mut self, id: u32) {
        if let Some(item) = self.items.iter_mut().find(|i| i.id == id) {
            item.pinned = !item.pinned;
        }
    }

    pub fn remove(&mut self, id: u32) {
        self.items.retain(|i| i.id != id);
    }

    pub fn clear_unpinned(&mut self) {
        self.items.retain(|i| i.pinned);
    }

    pub fn pinned_texts(&self) -> Vec<String> {
        self.items.iter().filter(|i| i.pinned).map(|i| i.text.clone()).collect()
    }

    /// Pinned first, then newest first. Only short previews go to the screen.
    pub fn search(&self, query: &str) -> Vec<Preview> {
        let query = query.trim().to_lowercase();
        let hits = |pinned: bool| {
            let query = &query;
            self.items
                .iter()
                .filter(move |i| i.pinned == pinned && (query.is_empty() || i.text.to_lowercase().contains(query)))
                .map(|i| Preview { id: i.id, pinned: i.pinned, preview: preview(&i.text) })
        };
        hits(true).chain(hits(false)).collect()
    }
}

fn preview(text: &str) -> String {
    let start: String = text.chars().take(PREVIEW_CHARS * 2).collect();
    let joined = start.split_whitespace().collect::<Vec<_>>().join(" ");
    joined.chars().take(PREVIEW_CHARS).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn previews(h: &History, q: &str) -> Vec<String> {
        h.search(q).into_iter().map(|p| p.preview).collect()
    }

    #[test]
    fn newest_first_and_repeats_move_to_the_front() {
        let mut h = History::default();
        for t in ["a", "b", "a"] {
            h.add(t.into());
        }
        assert_eq!(previews(&h, ""), ["a", "b"]);
    }

    #[test]
    fn ignores_blank_and_oversized_text() {
        let mut h = History::default();
        assert!(!h.add("  \n".into()));
        assert!(!h.add("x".repeat(MAX_CHARS + 1)));
        assert!(h.search("").is_empty());
    }

    #[test]
    fn pinned_items_stay_first_and_survive_the_limit_and_clearing() {
        let mut h = History::default();
        h.add("keep".into());
        h.toggle_pin(1);
        for i in 0..MAX_ITEMS + 5 {
            h.add(format!("t{i}"));
        }
        let all = previews(&h, "");
        assert_eq!(all.len(), MAX_ITEMS + 1);
        assert_eq!(all[0], "keep");
        h.clear_unpinned();
        assert_eq!(h.pinned_texts(), ["keep"]);
        assert_eq!(previews(&History::new(h.pinned_texts()), ""), ["keep"]);
    }

    #[test]
    fn search_ignores_case_and_keeps_the_full_text() {
        let mut h = History::default();
        let long = format!("Hello\n   World {}", "é".repeat(500));
        h.add(long.clone());
        h.add("other".into());
        let hits = h.search("WORLD");
        assert_eq!(hits.len(), 1);
        assert!(hits[0].preview.starts_with("Hello World"));
        assert_eq!(h.text(hits[0].id), Some(long.as_str()));
    }
}
