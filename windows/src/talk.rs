//! The conversation: listen, write the prompt, paste it, ask "Is this okay?", and press
//! Enter only after a yes. `World` is everything it can do outside itself, so this is
//! also the complete list of what Dewdrop is allowed to do to other apps:
//! paste its prompt, take its own paste back, and press Enter.

use crate::enhance::{Action, Answer, Input};
use serde::Serialize;

/// What the person does with buttons and keys while Dewdrop waits.
#[derive(Debug, PartialEq)]
pub enum Order {
    Enter,
    Cancel,
    Change(String),
    Speak, // listen again
    Done,  // finished talking
}

pub enum Heard {
    Sound(Vec<u8>),
    Nothing,
    Order(Order),
}

/// What the page shows.
#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(tag = "step", rename_all = "lowercase")]
pub enum Step {
    Listening,
    Thinking,
    Pasting { place: String },
    Ask { prompt: String, heard: String, place: String, listening: bool },
    Sent,
    Cancelled,
    Problem { text: String },
}

pub trait World {
    /// Records until the talking stops, or until an order comes.
    fn listen(&mut self) -> Heard;
    fn wait(&mut self) -> Order;
    fn think(&mut self, input: &Input, current: Option<&str>) -> Result<Answer, String>;
    /// An order that came while thinking.
    fn interrupted(&mut self) -> Option<Order>;
    /// Returns the name of the place it was pasted into.
    fn paste(&mut self, target: Option<&'static str>, prompt: &str) -> Result<String, String>;
    fn take_back(&mut self);
    fn press_enter(&mut self) -> Result<(), String>;
    /// Says "Is this okay?" out loud.
    fn ask_aloud(&mut self);
    fn tell(&mut self, step: Step);
}

/// `typed` is None when the person speaks.
pub fn talk(world: &mut impl World, typed: Option<String>) {
    let end = match conversation(world, typed) {
        Ok(step) => step,
        Err(text) => Step::Problem { text },
    };
    world.tell(end);
}

fn conversation(world: &mut impl World, typed: Option<String>) -> Result<Step, String> {
    let by_voice = typed.is_none();
    let mut input = match typed {
        Some(text) => Input::Text(text),
        None => {
            world.tell(Step::Listening);
            match world.listen() {
                Heard::Sound(sound) => Input::Sound(sound),
                Heard::Order(Order::Change(text)) => Input::Text(text),
                Heard::Order(_) => return Ok(Step::Cancelled),
                Heard::Nothing => return Err("I heard nothing.".into()),
            }
        }
    };
    let mut pasted: Option<(String, String, String)> = None; // prompt, heard, place
    let mut target = None;
    loop {
        world.tell(Step::Thinking);
        let result = world.think(&input, pasted.as_ref().map(|p| p.0.as_str()));
        if world.interrupted() == Some(Order::Cancel) {
            if pasted.is_some() {
                world.take_back();
            }
            return Ok(Step::Cancelled);
        }
        let answer = match result {
            Ok(answer) => answer,
            Err(problem) if pasted.is_none() => return Err(problem),
            // The prompt is still there, so the question stays open.
            Err(problem) => Answer { action: Action::Nothing, prompt: String::new(), heard: problem, target: None },
        };
        match answer.action {
            Action::Send => return finish(world),
            Action::Cancel => {
                world.take_back();
                return Ok(Step::Cancelled);
            }
            Action::Nothing if pasted.is_none() => return Err("I did not catch that.".into()),
            Action::Nothing => {}
            Action::Prompt => {
                if pasted.is_some() {
                    world.take_back();
                }
                target = answer.target.or(target);
                world.tell(Step::Pasting { place: String::new() });
                let place = world.paste(target, &answer.prompt)?;
                pasted = Some((answer.prompt, answer.heard, place));
            }
        }
        let Some((prompt, heard, place)) = &pasted else { return Ok(Step::Cancelled) };
        let ask = |listening| Step::Ask { prompt: prompt.clone(), heard: heard.clone(), place: place.clone(), listening };
        let mut listening = by_voice;
        if by_voice {
            world.tell(ask(false));
            world.ask_aloud();
        }
        input = loop {
            world.tell(ask(listening));
            let order = if listening {
                match world.listen() {
                    Heard::Sound(sound) => break Input::Sound(sound),
                    Heard::Nothing | Heard::Order(Order::Done) => {
                        listening = false; // from now on only the buttons
                        continue;
                    }
                    Heard::Order(order) => order,
                }
            } else {
                world.wait()
            };
            match order {
                Order::Enter => return finish(world),
                Order::Cancel => {
                    world.take_back();
                    return Ok(Step::Cancelled);
                }
                Order::Change(text) => break Input::Text(text),
                Order::Speak => listening = true,
                Order::Done => {}
            }
        };
    }
}

fn finish(world: &mut impl World) -> Result<Step, String> {
    world.press_enter().map(|()| Step::Sent)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;

    #[derive(Default)]
    struct Pretend {
        heard: VecDeque<Heard>,
        orders: VecDeque<Order>,
        answers: VecDeque<Result<Answer, String>>,
        stopped: bool,
        did: Vec<String>,
    }

    impl World for Pretend {
        fn listen(&mut self) -> Heard { self.heard.pop_front().unwrap_or(Heard::Nothing) }
        fn wait(&mut self) -> Order { self.orders.pop_front().expect("nobody answers") }
        fn think(&mut self, input: &Input, current: Option<&str>) -> Result<Answer, String> {
            let what = match input { Input::Text(t) => t.as_str(), Input::Sound(_) => "sound" };
            self.did.push(format!("think {what} {}", current.unwrap_or("-")));
            self.answers.pop_front().expect("no answer")
        }
        fn interrupted(&mut self) -> Option<Order> { self.stopped.then_some(Order::Cancel) }
        fn paste(&mut self, target: Option<&'static str>, prompt: &str) -> Result<String, String> {
            self.did.push(format!("paste {prompt} {}", target.unwrap_or("here")));
            Ok("ChatGPT".into())
        }
        fn take_back(&mut self) { self.did.push("take back".into()); }
        fn press_enter(&mut self) -> Result<(), String> { self.did.push("ENTER".into()); Ok(()) }
        fn ask_aloud(&mut self) { self.did.push("ask".into()); }
        fn tell(&mut self, step: Step) {
            if let Step::Sent | Step::Cancelled | Step::Problem { .. } = step { self.did.push(format!("{step:?}")); }
        }
    }

    fn answer(action: Action, prompt: &str, target: Option<&'static str>) -> Result<Answer, String> {
        Ok(Answer { action, prompt: prompt.into(), heard: String::new(), target })
    }
    fn sound() -> Heard { Heard::Sound(vec![1]) }

    #[test]
    fn by_voice_changed_once_and_then_sent() {
        let mut world = Pretend {
            heard: [sound(), sound(), sound()].into(),
            answers: [answer(Action::Prompt, "One", Some("chatgpt")), answer(Action::Prompt, "Two", None), answer(Action::Send, "", None)].into(),
            ..Default::default()
        };
        talk(&mut world, None);
        assert_eq!(world.did, ["think sound -", "paste One chatgpt", "ask", "think sound One", "take back", "paste Two chatgpt", "ask", "think sound Two", "ENTER", "Sent"]);
    }

    #[test]
    fn enter_is_never_pressed_without_a_yes() {
        // Silence, noise, errors and "cancel": the prompt may be there, but Enter is not pressed.
        let first = || answer(Action::Prompt, "One", None);
        let cases: Vec<Pretend> = vec![
            Pretend { heard: [Heard::Nothing].into(), ..Default::default() },
            Pretend { heard: [sound()].into(), answers: [answer(Action::Nothing, "", None)].into(), ..Default::default() },
            Pretend { heard: [sound()].into(), answers: [first()].into(), orders: [Order::Cancel].into(), ..Default::default() },
            Pretend { heard: [sound(), sound()].into(), answers: [first(), Err("no internet".into())].into(), orders: [Order::Done, Order::Cancel].into(), ..Default::default() },
            Pretend { heard: [sound(), sound()].into(), answers: [first(), answer(Action::Cancel, "", None)].into(), ..Default::default() },
            Pretend { heard: [sound(), Heard::Order(Order::Cancel)].into(), answers: [first()].into(), ..Default::default() },
            Pretend { heard: [sound()].into(), answers: [first()].into(), stopped: true, ..Default::default() },
        ];
        for mut world in cases {
            talk(&mut world, None);
            assert!(!world.did.contains(&"ENTER".to_string()), "{:?}", world.did);
            let pastes = world.did.iter().filter(|d| d.starts_with("paste")).count();
            assert_eq!(pastes, world.did.iter().filter(|d| *d == "take back").count(), "{:?}", world.did);
        }
    }

    #[test]
    fn typed_with_the_buttons() {
        let mut world = Pretend {
            answers: [answer(Action::Prompt, "One", None), answer(Action::Prompt, "Two", None)].into(),
            orders: [Order::Change("shorter".into()), Order::Enter].into(),
            ..Default::default()
        };
        talk(&mut world, Some("rough".into()));
        assert_eq!(world.did, ["think rough -", "paste One here", "think shorter One", "take back", "paste Two here", "ENTER", "Sent"]);
    }
}
