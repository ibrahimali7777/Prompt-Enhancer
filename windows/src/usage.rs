//! Reads how much Claude Code and Codex were used: the same rules as `basic/src/usage.js`.
//! It only takes token counts, session names, project folder names and limits from
//! the logs those programs keep on this computer. Nothing is sent anywhere.

use crate::chat::FOLDER;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const BUCKET: i64 = 10 * 60; // seconds
const DAY: f64 = 24.0 * 3600.0;
const WEEK: f64 = 7.0 * DAY;
const MAX_SESSIONS: usize = 8;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Limit {
    pub minutes: f64,
    pub percent: f64,
    pub resets: f64,
}

#[derive(Serialize, Debug)]
pub struct Session {
    title: String,
    activity: String,
    project: String,
    minutes: i64,
    tokens: i64,
    ago: i64,
    working: bool,
    done: usize,
    total: usize,
}

#[derive(Serialize, Debug)]
pub struct Tool {
    name: &'static str,
    five: i64,
    week: i64,
    hours: [i64; 24],
    sessions: Vec<Session>,
    limits: Vec<Limit>,
}

#[derive(Default)]
struct Log {
    offset: u64,
    buckets: HashMap<i64, i64>,
    title: String,
    first: String,
    activity: String,
    project: String,
    start: f64,
    last: f64,
    waiting: bool,
    done: usize,
    total: usize,
    last_id: String,
    last_tokens: i64,
    seen: i64,
    limits: Option<(f64, Vec<Limit>)>,
}

fn number(v: &Value) -> i64 {
    v.as_f64().map_or(0, |n| n.max(0.0) as i64)
}

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}

fn folder_name(path: &Value) -> Option<String> {
    let path = path.as_str().filter(|p| !p.is_empty())?;
    Some(path.split(['/', '\\']).rfind(|p| !p.is_empty()).unwrap_or("").to_owned())
}

/// Seconds since 1970 of a time like `2026-06-10T11:30:00.123Z`; both programs write it in UTC.
fn seconds(v: &Value) -> f64 {
    let t = text(v);
    let part = |from: usize, to: usize| t.get(from..to).and_then(|p| p.parse::<i64>().ok());
    let (Some(y), Some(m), Some(d), Some(h), Some(min), Some(s)) =
        (part(0, 4), part(5, 7), part(8, 10), part(11, 13), part(14, 16), part(17, 19))
    else {
        return 0.0;
    };
    let fraction = t.get(19..).unwrap_or("").trim_end_matches('Z').parse::<f64>().unwrap_or(0.0);
    // Counts days with years that start in March, so a leap day comes last.
    let (y, m) = if m > 2 { (y, m - 3) } else { (y - 1, m + 9) };
    let days = 365 * y + y.div_euclid(4) - y.div_euclid(100) + y.div_euclid(400) + (153 * m + 2) / 5 + d - 1 - 719_468;
    (days * 86_400 + h * 3600 + min * 60 + s) as f64 + fraction
}

/// The start of the first question, for sessions without a name of their own.
fn first_words(content: &Value) -> String {
    let parts = content.as_array().into_iter().flatten();
    let whole = content.as_str().or_else(|| parts.filter(|p| p["type"] == "text").find_map(|p| p["text"].as_str())).unwrap_or("");
    let line = whole.trim().lines().next().unwrap_or("").trim();
    // Text like this was written by a program, not by a person.
    if line.starts_with('<') { String::new() } else { line.chars().take(80).collect() }
}

/// What it is doing now, such as "Bash · Run the tests".
fn activity(tool: &Value, name: &str) -> String {
    let input = &tool["input"];
    let file = text(&input["file_path"]).rsplit(['/', '\\']).next().unwrap_or("");
    let about = [text(&input["description"]), file, text(&input["command"]), text(&input["pattern"])];
    let about = about.into_iter().find(|v| !v.is_empty()).unwrap_or("");
    let about: String = about.lines().next().unwrap_or("").chars().take(60).collect();
    if about.is_empty() { name.to_owned() } else { format!("{name} · {about}") }
}

impl Log {
    fn count(&mut self, time: f64, tokens: i64) {
        *self.buckets.entry((time / BUCKET as f64).floor() as i64).or_default() += tokens;
    }

    fn read_claude(&mut self, d: &Value) {
        let kind = text(&d["type"]);
        if kind == "ai-title" || kind == "summary" {
            let title = d["aiTitle"].as_str().or(d["summary"].as_str()).unwrap_or("");
            self.title = title.chars().take(80).collect();
        }
        let time = seconds(&d["timestamp"]);
        if time == 0.0 || (kind != "user" && kind != "assistant") {
            return;
        }
        if self.start == 0.0 {
            self.start = time;
        }
        self.last = time;
        let message = &d["message"];
        self.waiting = kind == "assistant" && message["stop_reason"] == "end_turn";
        if let Some(name) = folder_name(&d["cwd"]) {
            self.project = name;
        }
        if kind != "assistant" {
            if self.first.is_empty() && d["isMeta"] != true {
                self.first = first_words(&message["content"]);
            }
            return;
        }
        let u = &message["usage"];
        if u.is_object() {
            // One answer is written on several lines that repeat its totals. Text read
            // again from the cache is left out, because it would hide the real work.
            let tokens = number(&u["input_tokens"]) + number(&u["cache_creation_input_tokens"]) + number(&u["output_tokens"]);
            let id = text(&message["id"]);
            let repeated = !id.is_empty() && id == self.last_id;
            self.count(time, if repeated { tokens - self.last_tokens } else { tokens });
            self.last_id = id.to_owned();
            self.last_tokens = tokens;
        }
        for part in message["content"].as_array().into_iter().flatten() {
            if let Some(name) = part["name"].as_str().filter(|_| part["type"] == "tool_use") {
                self.activity = activity(part, name);
            }
            if part["type"] == "tool_use" && part["name"] == "TodoWrite" {
                if let Some(todos) = part["input"]["todos"].as_array() {
                    self.total = todos.len();
                    self.done = todos.iter().filter(|t| t["status"] == "completed").count();
                }
            }
        }
    }

    fn read_codex(&mut self, d: &Value) {
        let time = seconds(&d["timestamp"]);
        let p = &d["payload"];
        if time == 0.0 || !p.is_object() {
            return;
        }
        if self.start == 0.0 {
            self.start = time;
        }
        self.last = time;
        if let Some(name) = folder_name(&p["cwd"]) {
            self.project = name;
        }
        match text(&p["type"]) {
            "user_message" => {
                self.waiting = false;
                if self.title.is_empty() {
                    self.title = text(&p["message"]).trim().lines().next().unwrap_or("").chars().take(80).collect();
                }
            }
            "task_complete" => self.waiting = true,
            "token_count" => {
                let all = &p["info"]["total_token_usage"];
                if all.is_object() {
                    let now = number(&all["input_tokens"]) - number(&all["cached_input_tokens"]) + number(&all["output_tokens"]);
                    if now > self.seen {
                        self.count(time, now - self.seen);
                    }
                    self.seen = now;
                }
                let limits: Vec<Limit> = [&p["rate_limits"]["primary"], &p["rate_limits"]["secondary"]]
                    .into_iter()
                    .filter_map(|l| {
                        let resets = match (number(&l["resets_at"]), number(&l["resets_in_seconds"])) {
                            (0, 0) => 0.0,
                            (0, wait) => time + wait as f64,
                            (at, _) => at as f64,
                        };
                        Some(Limit { percent: l["used_percent"].as_f64()?.clamp(0.0, 100.0), minutes: number(&l["window_minutes"]) as f64, resets })
                    })
                    .collect();
                if !limits.is_empty() {
                    self.limits = Some((time, limits));
                }
            }
            _ => {}
        }
    }

    /// Reads only what was added since the last time.
    fn read_new(&mut self, file: &Path, size: u64, read: fn(&mut Log, &Value)) -> std::io::Result<()> {
        if size < self.offset {
            *self = Self::default();
        }
        if size == self.offset {
            return Ok(());
        }
        let mut file = BufReader::new(File::open(file)?);
        file.seek(SeekFrom::Start(self.offset))?;
        let mut line = Vec::new();
        loop {
            line.clear();
            let length = file.read_until(b'\n', &mut line)?;
            // An unfinished last line is read again next time.
            if line.last() != Some(&b'\n') {
                return Ok(());
            }
            self.offset += length as u64;
            if let Ok(entry) = serde_json::from_slice(&line) {
                read(self, &entry);
            }
        }
    }
}

fn find_logs(folder: &Path, depth: u32, oldest: f64, found: &mut Vec<(PathBuf, u64)>) {
    for item in fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = item.path();
        let Ok(kind) = item.file_type() else { continue };
        if kind.is_dir() && depth > 0 {
            find_logs(&path, depth - 1, oldest, found);
        } else if kind.is_file() && path.extension().is_some_and(|e| e == "jsonl") {
            let Ok(info) = fs::metadata(&path) else { continue };
            let changed = info.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok());
            if changed.is_some_and(|t| t.as_secs_f64() >= oldest) {
                found.push((path, info.len()));
            }
        }
    }
}

struct Source {
    name: &'static str,
    folder: PathBuf,
    read: fn(&mut Log, &Value),
    logs: HashMap<PathBuf, Log>,
}

pub struct Usage {
    sources: Vec<Source>,
    /// Claude Code's logs do not hold them; its answers do.
    pub claude_limits: Vec<Limit>,
}

impl Usage {
    pub fn new(home: &Path) -> Self {
        let place = |variable: &str, name: &str| std::env::var_os(variable).filter(|v| !v.is_empty()).map_or_else(|| home.join(name), PathBuf::from);
        let sources = vec![
            Source { name: "Claude Code", folder: place("CLAUDE_CONFIG_DIR", ".claude").join("projects"), read: Log::read_claude, logs: HashMap::new() },
            Source { name: "Codex", folder: place("CODEX_HOME", ".codex").join("sessions"), read: Log::read_codex, logs: HashMap::new() },
        ];
        Self { sources, claude_limits: vec![] }
    }

    pub fn read(&mut self, now: f64) -> Vec<Tool> {
        let mut result = vec![];
        for source in &mut self.sources {
            let mut files = vec![];
            find_logs(&source.folder, 3, now - WEEK, &mut files);
            source.logs.retain(|file, _| files.iter().any(|(f, _)| f == file));
            for (file, size) in &files {
                // A log that cannot be read now is tried again next time.
                let _ = source.logs.entry(file.clone()).or_default().read_new(file, *size, source.read);
            }
            if !files.is_empty() {
                let known = if source.name == "Claude Code" { self.claude_limits.clone() } else { vec![] };
                result.push(report(source, now, known));
            }
        }
        result
    }
}

fn report(source: &Source, now: f64, limits: Vec<Limit>) -> Tool {
    let mut tool = Tool { name: source.name, five: 0, week: 0, hours: [0; 24], sessions: vec![], limits };
    let mut limits_time = 0.0;
    for (file, log) in &source.logs {
        for (key, n) in &log.buckets {
            let age = now - (key * BUCKET) as f64;
            if age < WEEK {
                tool.week += n;
            }
            if age < 5.0 * 3600.0 {
                tool.five += n;
            }
            if (0.0..DAY).contains(&age) {
                tool.hours[23 - (age / 3600.0) as usize] += n;
            }
        }
        if let Some((time, limits)) = log.limits.as_ref().filter(|(time, _)| *time > limits_time) {
            limits_time = *time;
            tool.limits = limits.clone();
        }
        // Helpers started by a session count towards the totals, but are not sessions.
        if log.last == 0.0 || now - log.last > DAY || file.iter().any(|part| part == "subagents") {
            continue;
        }
        if log.project == FOLDER {
            continue; // the island's own chat
        }
        let ago = (now - log.last).max(0.0);
        let title = [log.title.as_str(), &log.first, &log.project, source.name].into_iter().find(|t| !t.is_empty()).unwrap_or("");
        tool.sessions.push(Session {
            title: title.to_owned(),
            activity: log.activity.clone(),
            project: log.project.clone(),
            minutes: ((log.last - log.start) / 60.0) as i64,
            tokens: log.buckets.values().sum(),
            ago: ago as i64,
            working: !log.waiting && ago < 180.0,
            done: log.done,
            total: log.total,
        });
    }
    tool.sessions.sort_by_key(|s| s.ago);
    tool.sessions.truncate(MAX_SESSIONS);
    for limit in &mut tool.limits {
        if limit.resets > 0.0 && limit.resets < now {
            limit.percent = 0.0;
        }
    }
    tool
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn write(home: &Path, files: &Value) {
        for (name, lines) in files.as_object().unwrap() {
            let file = home.join(name);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            let mut out = fs::OpenOptions::new().create(true).append(true).open(file).unwrap();
            for line in lines.as_array().unwrap() {
                writeln!(out, "{}", line.as_str().map_or_else(|| line.to_string(), str::to_owned)).unwrap();
            }
        }
    }

    /// 0 and 0.0 are the same number in JavaScript, but not to serde_json.
    fn plain(v: &Value) -> Value {
        match v {
            Value::Number(n) => n.as_f64().into(),
            Value::Array(a) => a.iter().map(plain).collect(),
            Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), plain(v))).collect()),
            other => other.clone(),
        }
    }

    // The same made-up logs are used by the basic version's test.
    #[test]
    fn reads_usage_and_only_what_is_new_the_second_time() {
        let fixture: Value = serde_json::from_str(include_str!("../../basic/test/usage-fixture.json")).unwrap();
        let home = std::env::temp_dir().join(format!("usage-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        fs::create_dir_all(&home).unwrap();
        std::env::remove_var("CLAUDE_CONFIG_DIR");
        std::env::remove_var("CODEX_HOME");
        let now = fixture["now"].as_f64().unwrap();
        let mut usage = Usage::new(&home);
        assert!(usage.read(now).is_empty());
        write(&home, &fixture["files"]);
        let mut read = || plain(&serde_json::to_value(usage.read(now)).unwrap());
        assert_eq!(read(), plain(&fixture["first"]));
        write(&home, &fixture["added"]);
        assert_eq!(read()[0], plain(&fixture["second"]));
        let _ = fs::remove_dir_all(&home);
    }
}
