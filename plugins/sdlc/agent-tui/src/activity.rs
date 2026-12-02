use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

#[derive(Default, PartialEq, Eq)]
pub(crate) struct Activity {
    roles: BTreeMap<String, (usize, usize)>,
    active_sessions: BTreeSet<String>,
    models: BTreeMap<String, String>,
}

impl Activity {
    pub fn read(project: &Path) -> Self {
        Self::read_for(project, None)
    }

    pub fn read_for(project: &Path, codex: Option<bool>) -> Self {
        let mut activity = Self::default();
        for session in entries(&project.join(".claude/sdlc-activity.local")) {
            let is_codex = session.file_name().and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with("codex-"));
            if codex.is_some_and(|codex| codex != is_codex) {
                continue;
            }
            for path in entries(&session) {
                if path.extension().and_then(|value| value.to_str()) != Some("state") {
                    continue;
                }
                let Ok(value) = fs::read_to_string(path) else { continue };
                let mut fields = value.trim_end().split('\t');
                let (Some(role), Some(state)) = (fields.next(), fields.next()) else { continue };
                if let Some(model) = fields.next() {
                    activity.models.insert(role.to_owned(), model.to_owned());
                }
                let counts = activity.roles.entry(role.to_owned()).or_default();
                match state {
                    "running" => {
                        counts.0 += 1;
                        if let Some(id) = session.file_name().and_then(|value| value.to_str()) {
                            activity.active_sessions.insert(id.to_owned());
                        }
                    }
                    "finished" => counts.1 += 1,
                    _ => {}
                }
            }
        }
        activity
    }

    pub fn model(&self, role: &str) -> Option<&str> {
        self.models.get(role).map(String::as_str)
    }

    pub fn session_active(&self, id: &str) -> bool {
        self.active_sessions.contains(id)
    }

    pub fn running(&self) -> usize {
        self.roles.values().map(|counts| counts.0).sum()
    }

    pub fn label(&self, role: &str) -> String {
        match self.roles.get(role).copied().unwrap_or_default() {
            (running, _) if running > 0 => format!("RUN ×{running}"),
            (_, finished) if finished > 0 => format!("END ×{finished}"),
            _ => "IDLE".into(),
        }
    }
}

fn entries(path: &Path) -> impl Iterator<Item = std::path::PathBuf> {
    fs::read_dir(path)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .map(|entry| entry.path())
}
