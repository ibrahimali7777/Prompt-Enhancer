//! Chat and limits, using the Claude Code that the user installed: see also `enhance.rs`.
//! It runs as it is and signs in by itself; the island never sees
//! a password or a sign-in.

use crate::usage::Limit;
use serde::Serialize;
use serde_json::Value;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::{fs, thread};

/// Its own folder, which also marks these sessions.
pub const FOLDER: &str = "Dynamic Island Chat";
const MAX_COPIED: usize = 20_000;
const SYSTEM: &str = "You answer inside a small desktop panel. Be brief and friendly. Write plain text without Markdown.";
const SIGN_IN: &str = "Claude Code is not signed in. Open a terminal, run \"claude\" and sign in once, then try again.";

/// Something Claude Code said. The page gets this too, without the last two fields.
#[derive(Serialize, Default, Debug, Clone, PartialEq)]
pub struct Reply {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    pub done: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
    #[serde(skip)]
    pub limits: Vec<Limit>,
    #[serde(skip)]
    session: Option<String>,
}

impl Reply {
    pub fn problem(text: &str) -> Self {
        Self { done: true, problem: Some(text.to_owned()), ..Self::default() }
    }
}

/// Where its installers put it: the normal installer, npm, and anywhere on the PATH.
fn find_claude(home: &Path) -> Option<PathBuf> {
    let name = if cfg!(windows) { "claude.exe" } else { "claude" };
    let path = std::env::var_os("PATH").unwrap_or_default();
    let mut places: Vec<PathBuf> = std::env::split_paths(&path).filter(|p| p.is_absolute()).map(|p| p.join(name)).collect();
    places.push(home.join(".local/bin").join(name));
    if let Some(data) = std::env::var_os("APPDATA") {
        places.push(PathBuf::from(data).join("npm/node_modules/@anthropic-ai/claude-code/bin").join(name));
    }
    places.into_iter().find(|p| p.is_file())
}

/// What one line of Claude Code's answer means.
fn read_line(line: &[u8]) -> Option<Reply> {
    let d: Value = serde_json::from_slice(line).ok()?;
    match d["type"].as_str()? {
        "stream_event" if d["parent_tool_use_id"].is_null() => {
            let delta = &d["event"]["delta"];
            let text = delta["text"].as_str().filter(|_| delta["type"] == "text_delta")?;
            Some(Reply { text: Some(text.to_owned()), ..Reply::default() })
        }
        "rate_limit_event" => {
            let windows = &d["rate_limit_info"]["unifiedWindows"];
            let limits: Vec<Limit> = [("five_hour", 300.0), ("seven_day", 10080.0)]
                .into_iter()
                .filter_map(|(key, minutes)| {
                    let used = windows[key]["utilization"].as_f64()?;
                    Some(Limit { minutes, percent: (used * 100.0).clamp(0.0, 100.0), resets: windows[key]["resetsAt"].as_f64().unwrap_or(0.0) })
                })
                .collect();
            (!limits.is_empty()).then(|| Reply { limits, ..Reply::default() })
        }
        "result" if d["is_error"] == true => {
            let problem = d["result"].as_str().filter(|r| !r.is_empty()).unwrap_or("Claude could not answer.");
            let lower = problem.to_lowercase();
            let sign_in = ["login", "log in", "signin", "sign in", "authenticat"].iter().any(|w| lower.contains(w));
            Some(if sign_in { Reply::problem(SIGN_IN) } else { Reply::problem(&problem.chars().take(400).collect::<String>()) })
        }
        "result" => Some(Reply { done: true, session: d["session_id"].as_str().map(str::to_owned), ..Reply::default() }),
        _ => None,
    }
}

#[derive(Default)]
struct Turn {
    number: u64,
    child: Option<Child>,
    session: Option<String>,
}

#[derive(Clone)]
pub struct Chat {
    folder: PathBuf,
    home: PathBuf,
    turn: Arc<Mutex<Turn>>,
}

impl Chat {
    pub fn new(data: &Path, home: &Path) -> Self {
        Self { folder: data.join(FOLDER), home: home.to_owned(), turn: Arc::default() }
    }

    pub fn ready(&self) -> bool {
        find_claude(&self.home).is_some()
    }

    fn turn(&self) -> std::sync::MutexGuard<'_, Turn> {
        self.turn.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Starts Claude Code. It gets no tools and no settings, so it can only talk.
    fn start(&self, prompt: String, model: &str, system: &str, session: &[&str]) -> Result<Child, &'static str> {
        const FAILED: &str = "Claude Code could not start.";
        let program = find_claude(&self.home).ok_or("Claude Code was not found on this PC.")?;
        fs::create_dir_all(&self.folder).map_err(|_| FAILED)?;
        let mut command = Command::new(program);
        command
            .args(["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"])
            .args(["--tools", "", "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands"])
            .args(["--model", model, "--system-prompt", system])
            .args(session)
            .current_dir(&self.folder)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // no console window
        let mut child = command.spawn().map_err(|_| FAILED)?;
        if let Some(mut input) = child.stdin.take() {
            // It may close before reading everything.
            thread::spawn(move || input.write_all(prompt.as_bytes()));
        }
        Ok(child)
    }

    /// Asks, and calls `tell` with each part of the answer from another thread.
    pub fn ask(&self, text: &str, copied: Option<&str>, fresh: bool, tell: impl Fn(Reply) + Send + 'static) {
        self.stop();
        let prompt = match copied {
            Some(copied) => format!("{text}\n\nThe text:\n{}", copied.chars().take(MAX_COPIED).collect::<String>()),
            None => text.to_owned(),
        };
        let mut turn = self.turn();
        if fresh {
            turn.session = None;
        }
        turn.number += 1;
        let number = turn.number;
        let session = turn.session.clone();
        let resume: Vec<&str> = session.iter().flat_map(|s| ["--resume", s]).collect();
        let mut child = match self.start(prompt, "sonnet", SYSTEM, &resume) {
            Ok(child) => child,
            Err(problem) => return tell(Reply::problem(problem)),
        };
        let output = child.stdout.take();
        turn.child = Some(child);
        drop(turn);
        let chat = self.clone();
        thread::spawn(move || {
            read_all(output, |reply| {
                let mut turn = chat.turn();
                if turn.number != number {
                    return; // an older question that was stopped
                }
                if reply.session.is_some() {
                    turn.session = reply.session.clone();
                }
                let stopped = turn.child.is_none();
                drop(turn);
                tell(if reply.problem.is_some() && stopped { Reply::problem("Stopped.") } else { reply });
            });
            let mut turn = chat.turn();
            if turn.number == number {
                if let Some(mut child) = turn.child.take() {
                    let _ = child.wait();
                }
            }
        });
    }

    pub fn stop(&self) {
        if let Some(mut child) = self.turn().child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    /// One question with its own rules, that is not kept. Waits for the whole answer.
    pub fn once(&self, system: &str, prompt: String) -> Result<String, String> {
        let mut child = self.start(prompt, "sonnet", system, &["--no-session-persistence"])?;
        let (mut text, mut problem) = (String::new(), None);
        read_all(child.stdout.take(), |reply| {
            text.push_str(reply.text.as_deref().unwrap_or_default());
            problem = problem.take().or(reply.problem);
        });
        let _ = child.wait();
        problem.map_or(Ok(text), Err)
    }

    /// Claude Code reports the limits with every answer, so the shortest question is
    /// enough. Waits for the answer, and returns what went wrong, or nothing.
    pub fn check_limits(&self) -> (Vec<Limit>, &'static str) {
        let Ok(mut child) = self.start("Reply with only: OK".to_owned(), "haiku", SYSTEM, &["--no-session-persistence"]) else {
            return (vec![], "Could not check");
        };
        let (mut limits, mut problem) = (vec![], false);
        read_all(child.stdout.take(), |reply| {
            problem |= reply.problem.is_some();
            if !reply.limits.is_empty() {
                limits = reply.limits;
            }
        });
        let _ = child.wait();
        let word = if problem { "Could not check" } else if limits.is_empty() { "No limits reported" } else { "" };
        (limits, word)
    }
}

/// Passes on everything that is said, and always ends with one `done`.
fn read_all(output: Option<impl std::io::Read>, mut say: impl FnMut(Reply)) {
    for line in output.map(BufReader::new).into_iter().flat_map(|o| o.split(b'\n')).map_while(Result::ok) {
        if let Some(reply) = read_line(&line) {
            let done = reply.done;
            say(reply);
            if done {
                return;
            }
        }
    }
    say(Reply::problem("Claude Code stopped without an answer."));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn understands_the_answers() {
        let text = br#"{"type":"stream_event","event":{"delta":{"type":"text_delta","text":"Hi"}},"parent_tool_use_id":null}"#;
        assert_eq!(read_line(text).unwrap().text.as_deref(), Some("Hi"));
        let limits = br#"{"type":"rate_limit_event","rate_limit_info":{"unifiedWindows":{"five_hour":{"utilization":0.25,"resetsAt":7},"other":{}}}}"#;
        assert_eq!(read_line(limits).unwrap().limits, [Limit { minutes: 300.0, percent: 25.0, resets: 7.0 }]);
        let done = read_line(br#"{"type":"result","is_error":false,"session_id":"one"}"#).unwrap();
        assert!(done.done && done.problem.is_none() && done.session.as_deref() == Some("one"));
        let signed_out = read_line(br#"{"type":"result","is_error":true,"result":"Not logged in. Please run /login"}"#).unwrap();
        assert_eq!(signed_out.problem.as_deref(), Some(SIGN_IN));
        assert!(read_line(b"not json").is_none());
    }

    #[cfg(unix)]
    #[test]
    fn talks_to_the_installed_program() {
        use std::os::unix::fs::PermissionsExt;
        use std::sync::mpsc::channel;
        let home = std::env::temp_dir().join(format!("chat-{}", std::process::id()));
        fs::create_dir_all(home.join(".local/bin")).unwrap();
        let program = home.join(".local/bin/claude");
        let script = r#"#!/bin/sh
asked=$(cat); case "$*" in *"--resume one"*) asked="again $asked";; esac
case "$asked" in *wait*) sleep 9;; esac
printf '{"type":"stream_event","event":{"delta":{"type":"text_delta","text":"%s"}}}\n' "$asked"
echo '{"type":"rate_limit_event","rate_limit_info":{"unifiedWindows":{"seven_day":{"utilization":0.5,"resetsAt":9}}}}'
echo '{"type":"result","is_error":false,"session_id":"one"}'
"#;
        fs::write(&program, script).unwrap();
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
        std::env::set_var("PATH", "/usr/bin:/bin"); // not a real one
        let chat = Chat::new(&home, &home);
        assert!(chat.ready());
        let ask = |text: &str, fresh| {
            let (send, receive) = channel();
            chat.ask(text, None, fresh, move |r| drop(send.send(r)));
            receive
        };
        let first: Vec<Reply> = ask("hello", true).iter().collect();
        assert_eq!(first[0].text.as_deref(), Some("hello"));
        assert!(first.last().unwrap().done);
        assert_eq!(ask("hello", false).iter().next().unwrap().text.as_deref(), Some("again hello"));
        assert_eq!(chat.once("rules", "one".into()).as_deref(), Ok("one"));
        assert_eq!(chat.check_limits(), (vec![Limit { minutes: 10080.0, percent: 50.0, resets: 9.0 }], ""));
        let waiting = ask("wait", false);
        chat.stop();
        let _ = waiting.recv_timeout(std::time::Duration::from_secs(8)).map(|r| assert!(r.done));
        let _ = fs::remove_dir_all(home);
    }
}
