use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use crate::activity::Activity;

use serde::{Deserialize, Serialize};
use serde_json::Value;

const TAIL_BYTES: u64 = 512 * 1024;

#[derive(Default, Deserialize, Serialize)]
pub(crate) struct Context {
    session: String,
    usage: Option<Usage>,
}

#[derive(Deserialize, Serialize)]
struct Usage {
    model: String,
    input: u64,
    output: u64,
    cache_read: u64,
    cache_write: u64,
    timestamp: String,
}

pub(crate) fn read_codex(project: &Path) -> Context {
    File::open(project.join(".claude/sdlc-activity.local/codex-usage.json"))
        .ok()
        .and_then(|file| serde_json::from_reader(file.take(8192)).ok())
        .unwrap_or_default()
}

pub(crate) fn read(project: &Path, activity: &Activity) -> Context {
    let Some(config) = std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".claude")))
    else {
        return Context::default();
    };
    let directory_key: String = project.to_string_lossy().chars()
        .map(|character| if character.is_ascii_alphanumeric() { character } else { '-' })
        .collect();
    let Ok(entries) = fs::read_dir(config.join("projects").join(directory_key)) else {
        return Context::default();
    };
    let mut sessions: Vec<_> = entries.filter_map(Result::ok).filter_map(|entry| {
        let path = entry.path();
        if path.extension()?.to_str()? != "jsonl" || !entry.file_type().ok()?.is_file() {
            return None;
        }
        let time = entry.metadata().ok()?.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        let recent = time.elapsed().unwrap_or_default() < Duration::from_secs(15 * 60);
        let active = recent && activity.session_active(path.file_stem()?.to_str()?);
        Some((active, time, path))
    }).collect();
    sessions.sort_unstable_by(|a, b| b.cmp(a));
    sessions.into_iter().take(8).find_map(|(_, _, path)| {
        let source = tail(&path)?;
        let id = path.file_stem()?.to_str()?;
        parse(&source, project, id)
    }).unwrap_or_default()
}

fn tail(path: &Path) -> Option<Vec<u8>> {
    let mut file = File::open(path).ok()?;
    let length = file.metadata().ok()?.len();
    let start = length.saturating_sub(TAIL_BYTES);
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut bytes = Vec::new();
    file.take(TAIL_BYTES).read_to_end(&mut bytes).ok()?;
    if start > 0 {
        let first = bytes.iter().position(|&byte| byte == b'\n')?;
        bytes.drain(..=first);
    }
    Some(bytes)
}

fn parse(bytes: &[u8], project: &Path, session: &str) -> Option<Context> {
    let mut context = Context { session: session.to_owned(), ..Context::default() };
    let mut belongs_to_project = false;
    let mut after_compaction = true;
    for line in bytes.rsplit(|&byte| byte == b'\n') {
        let Ok(entry) = serde_json::from_slice::<Value>(line) else { continue };
        if entry["subtype"] == "compact_boundary" {
            after_compaction = false;
        }
        let Some(cwd) = entry["cwd"].as_str() else { continue };
        if !Path::new(cwd).starts_with(project) {
            continue;
        }
        belongs_to_project = true;
        if entry["isSidechain"] == true || entry["isMeta"] == true || !after_compaction {
            continue;
        }
        if entry["type"] != "assistant" {
            continue;
        }
        let message = &entry["message"];
        if context.usage.is_none() {
            let counts = &message["usage"];
            if let Some(model) = message["model"].as_str().filter(|model| !model.starts_with('<')) {
                if counts["input_tokens"].is_u64() {
                    context.usage = Some(Usage {
                        model: model.to_owned(),
                        input: counts["input_tokens"].as_u64().unwrap_or(0),
                        output: counts["output_tokens"].as_u64().unwrap_or(0),
                        cache_read: counts["cache_read_input_tokens"].as_u64().unwrap_or(0),
                        cache_write: counts["cache_creation_input_tokens"].as_u64().unwrap_or(0),
                        timestamp: entry["timestamp"].as_str().unwrap_or("").to_owned(),
                    });
                }
            }
        }
        if context.usage.is_some() {
            break;
        }
    }
    belongs_to_project.then_some(context)
}

impl Context {
    pub(crate) fn limits(&self, project: &Path) -> Option<Value> {
        let id = &self.session;
        if id.is_empty() || id.len() > 128 || !id.bytes().all(|byte| {
            byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_'
        }) {
            return None;
        }
        let directory = project.join(".claude/sdlc-activity.local/usage").join(id);
        let now = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).ok()?.as_secs_f64();
        let mut candidates: Vec<Value> = fs::read_dir(directory).ok()?.filter_map(Result::ok).filter_map(|entry| {
            if entry.path().extension()?.to_str()? != "json" || !entry.file_type().ok()?.is_file() {
                return None;
            }
            let mut data: Value = serde_json::from_reader(File::open(entry.path()).ok()?.take(8192)).ok()?;
            if data["session_id"].as_str()? != id || !process_matches(&data) {
                return None;
            }
            if let Some(windows) = data["windows"].as_object_mut() {
                windows.retain(|_, window| window["resets_at"].as_f64().is_none_or(|reset| reset > now));
            }
            Some(data)
        }).collect();
        let reference = candidates.iter()
            .max_by_key(|data| data["updated_at"].as_u64().unwrap_or(0))?;
        let resets = ["five_hour", "seven_day"].map(|name| reference["windows"][name]["resets_at"].as_f64());
        candidates.sort_by(|a, b| {
            // Periodic refreshes can replay older account limits from another
            // Claude process which resumed the same conversation. Within the
            // same reset window, favor the snapshot that observed more usage.
            for (name, reset) in ["five_hour", "seven_day"].into_iter().zip(resets) {
                if let Some(reset) = reset {
                    let percent = |data: &Value| {
                        let window = &data["windows"][name];
                        if window["resets_at"].as_f64() == Some(reset) {
                            window["used_percentage"].as_f64().unwrap_or(-1.0)
                        } else {
                            -1.0
                        }
                    };
                    let order = percent(a).total_cmp(&percent(b));
                    if order.is_ne() {
                        return order;
                    }
                }
            }
            a["updated_at"].as_u64().cmp(&b["updated_at"].as_u64())
        });
        let data = candidates.pop()?;
        Some(data)
    }
}

fn process_matches(data: &Value) -> bool {
    let Some(pid) = data["process_id"].as_u64() else { return false };
    let Some(started) = data["process_started"].as_str() else { return false };
    let Ok(stat) = fs::read_to_string(format!("/proc/{pid}/stat")) else { return false };
    stat.rsplit_once(')')
        .and_then(|(_, fields)| fields.split_whitespace().nth(19))
        == Some(started)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_usage_for_repo_without_transcript_content() {
        let entries = br#"{"cwd":"/repo","type":"assistant","message":{"model":"old","usage":{"input_tokens":999},"content":"old"}}
{"cwd":"/repo","type":"system","subtype":"compact_boundary"}
{"cwd":"/other","type":"assistant","message":{"model":"wrong","usage":{"input_tokens":888}}}
{"cwd":"/repo","type":"user","message":{"content":"current question"}}
{"cwd":"/repo","type":"assistant","message":{"model":"current","usage":{"input_tokens":3,"cache_read_input_tokens":40,"output_tokens":4},"content":[{"type":"thinking","thinking":"exclude"},{"type":"tool_use","input":{"secret":"exclude"}},{"type":"text","text":"current response"}]}}"#;
        let context = parse(entries, Path::new("/repo"), "test").unwrap();
        assert_eq!(context.usage.as_ref().unwrap().cache_read, 40);
        let serialized = serde_json::to_string(&context).unwrap();
        assert!(!serialized.contains("current response"));
        let compacted = parse(
            br#"{"cwd":"/repo","type":"assistant","message":{"model":"old","usage":{"input_tokens":999}}}
{"cwd":"/repo","type":"system","subtype":"compact_boundary"}
{"cwd":"/repo","type":"user","message":{"content":"new"}}"#,
            Path::new("/repo"), "test",
        ).unwrap();
        assert!(compacted.usage.is_none());
        assert!(parse(entries, Path::new("/unrelated"), "test").is_none());
    }
}
