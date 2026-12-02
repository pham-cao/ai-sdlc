mod graph;

use std::fs;
use std::io::{self, Write};
use std::path::Path;

use crate::{display_text, screen::Screen};

const PAGE_SIZE: usize = 8;

#[derive(Default, Debug, serde::Serialize)]
struct Task {
    id: String,
    title: String,
    owner: String,
    state: String,
    dependencies: Vec<String>,
    attempts: usize,
    bugs: Vec<String>,
}

impl Task {
    fn badge(&self) -> (&'static str, &'static str) {
        match self.state.as_str() {
            "todo" => ("TODO", "38;5;248"),
            "doing" => ("DOING", "1;38;2;8;8;8;48;2;255;106;61"),
            "done" => ("DONE", "38;2;154;154;150"),
            "blocked" => ("BLOCKED", "1;38;2;255;106;61;48;2;20;12;8"),
            _ => ("UNKNOWN", "38;5;248"),
        }
    }
}

#[derive(Default, Debug, serde::Serialize)]
struct Feature {
    slug: String,
    phase: String,
    has_ui: Option<bool>,
    pr: String,
    tasks: Vec<Task>,
}

#[derive(Default, Debug, serde::Serialize)]
pub(crate) struct Monitor {
    current: String,
    project: String,
    phase: String,
    runtime: String,
    state: String,
    waiting: String,
    features: Vec<Feature>,
}

// Read the block structure written by the PM status template.
fn parse(source: &str) -> Monitor {
    let mut monitor = Monitor::default();
    let mut in_features = false;
    let mut tasks_indent = None;
    let mut dependency_indent = None;
    let mut task_fields = 0;
    for line in source.lines() {
        let content = line.trim_start();
        if content.is_empty() || content.starts_with('#') {
            continue;
        }
        let indent = line.len() - content.len();
        if indent == 0 && !content.starts_with('-') {
            in_features = content.starts_with("features:");
            tasks_indent = None;
            dependency_indent = None;
            if let Some((key, value)) = content.split_once(':') {
                match key {
                    "current_feature" => monitor.current = scalar(value),
                    "project" => monitor.project = scalar(value),
                    "runtime" => monitor.runtime = scalar(value),
                    "phase" => monitor.phase = scalar(value),
                    "state" => monitor.state = scalar(value),
                    "waiting_for" => monitor.waiting = scalar(value),
                    _ => {}
                }
            }
        }
        if !in_features {
            continue;
        }
        if let Some(value) = content.strip_prefix("- slug:") {
            monitor.features.push(Feature { slug: scalar(value), ..Feature::default() });
            tasks_indent = None;
            dependency_indent = None;
            continue;
        }
        let Some(feature) = monitor.features.last_mut() else { continue };
        if content.starts_with("tasks:") {
            tasks_indent = Some(indent);
            dependency_indent = None;
            continue;
        }
        let Some(tasks_start) = tasks_indent else {
            if let Some((key, value)) = content.split_once(':') {
                let value = scalar(value);
                match key {
                    "phase" => feature.phase = value,
                    "has_ui" => feature.has_ui = value.parse().ok(),
                    "pr" => feature.pr = value,
                    _ => {}
                }
            }
            continue;
        };
        if indent < tasks_start || (indent == tasks_start && !content.starts_with('-')) {
            tasks_indent = None;
            continue;
        }
        if let Some(value) = content.strip_prefix("- id:") {
            feature.tasks.push(Task { id: scalar(value), ..Task::default() });
            task_fields = indent + 2;
            dependency_indent = None;
            continue;
        }
        let Some(task) = feature.tasks.last_mut() else { continue };
        if dependency_indent.is_some_and(|depth| indent >= depth) {
            if let Some(dependency) = content.strip_prefix("- ") {
                task.dependencies.push(scalar(dependency));
                continue;
            }
        }
        dependency_indent = None;
        if indent != task_fields {
            continue;
        }
        let Some((key, value)) = content.split_once(':') else { continue };
        match key {
            "title" => task.title = scalar(value),
            "owner" => task.owner = scalar(value),
            "state" => task.state = scalar(value),
            "attempts" => task.attempts = scalar(value).parse().unwrap_or_default(),
            "bugs" => {
                let value = scalar(value);
                if let Some(list) = value.strip_prefix('[').and_then(|value| value.strip_suffix(']')) {
                    task.bugs = list.split(',').map(scalar).filter(|id| !id.is_empty()).collect();
                }
            }
            "depends_on" => {
                let value = scalar(value);
                if let Some(list) = value.strip_prefix('[').and_then(|value| value.strip_suffix(']')) {
                    task.dependencies = list.split(',').map(scalar).filter(|id| !id.is_empty()).collect();
                } else if value.is_empty() {
                    dependency_indent = Some(indent);
                }
            }
            _ => {}
        }
    }
    monitor
}

fn scalar(value: &str) -> String {
    let value = value.trim();
    if let Some(quote) = value.chars().next().filter(|c| matches!(c, '\'' | '"')) {
        if let Some(end) = value.rfind(quote).filter(|&end| end > 0) {
            return value[1..end].to_owned();
        }
    }
    value.split_once(" #").map_or(value, |(value, _)| value).trim().to_owned()
}

impl Monitor {
    pub(crate) fn uses_codex(&self) -> bool {
        self.runtime == "codex"
    }

    fn feature_index(&self, selected: Option<usize>) -> usize {
        selected
            .or_else(|| self.features.iter().position(|feature| feature.slug == self.current))
            .unwrap_or(0)
            .min(self.features.len().saturating_sub(1))
    }

    pub(crate) fn move_feature(&self, selected: Option<usize>, next: bool) -> usize {
        let index = self.feature_index(selected);
        if next {
            (index + 1).min(self.features.len().saturating_sub(1))
        } else {
            index.saturating_sub(1)
        }
    }

    pub(crate) fn draw(
        source: &io::Result<String>,
        screen: &Screen,
        out: &mut impl Write,
        selected: Option<usize>,
        page: usize,
        task_id: &str,
    ) -> io::Result<()> {
        let monitor = source.as_ref().map(|source| parse(source)).unwrap_or_default();
        let index = monitor.feature_index(selected);
        let feature = monitor.features.get(index);
        let width = screen.width - 2;
        let title = format!("PM DASHBOARD   {}  {}",
            if monitor.project.is_empty() { "" } else { "·" },
            monitor.project);
        writeln!(out, " {}  {}", screen.key("SDLC"), screen.accent(&fit(title.trim_end(), width - 8)))?;
        writeln!(out, " {}", screen.muted(&"─".repeat(width)))?;
        let summary = match (source, feature) {
            (Err(error), _) if error.kind() == io::ErrorKind::NotFound => {
                "Waiting for docs/project/status.yaml".into()
            }
            (Err(error), _) => format!("Cannot read task status: {error}"),
            (_, Some(feature)) => format!("{}  [{}/{}]", feature.slug, index + 1, monitor.features.len()),
            _ => "No features in the PM plan yet".into(),
        };
        let phase = feature.map_or(monitor.phase.as_str(), |feature| feature.phase.as_str());
        let heading = format!("{summary}   ·   {phase}   ·   {}", monitor.state);
        writeln!(out, " {}", fit(&heading, width))?;
        let tasks = feature.map_or(&[][..], |feature| feature.tasks.as_slice());
        let count = |state| tasks.iter().filter(|task| task.state == state).count();
        let counters = format!(
            "XONG {:02}/{}   ĐANG LÀM {:02}   CHƯA LÀM {:02}   BỊ CHẶN {:02}",
            count("done"), tasks.len(), count("doing"), count("todo"), count("blocked")
        );
        writeln!(out, " {}", screen.accent(&fit(&counters, width)))?;
        let gate = if monitor.state == "waiting_user" && !monitor.waiting.is_empty() {
            format!("CẦN BẠN QUYẾT   {}", monitor.waiting)
        } else if monitor.state == "waiting_user" {
            "CẦN BẠN QUYẾT   PM đang chờ phản hồi".into()
        } else {
            "PM   Không có yêu cầu đang chờ".into()
        };
        let gate = fit(&gate, width);
        let gate = if monitor.state == "waiting_user" { screen.accent(&gate) } else { screen.muted(&gate) };
        writeln!(out, " {gate}")?;
        let pipeline = feature.map_or_else(String::new, |feature| pipeline(feature));
        writeln!(out, " {}", screen.muted(&fit(&pipeline, width)))?;

        let selected_task = tasks.iter().find(|task| task.id.eq_ignore_ascii_case(task_id))
            .or_else(|| tasks.iter().find(|task| task.state == "doing"))
            .or_else(|| tasks.iter().find(|task| task.state == "blocked"))
            .or_else(|| tasks.first());
        if screen.width >= graph::MIN_WIDTH {
            let workspace = Screen { width: graph_width(screen.width), height: screen.height, color: screen.color };
            let mut frame = Vec::new();
            graph::Graph::new(tasks, workspace.width, workspace.height).draw(
                &workspace, &mut frame, page, selected_task.map(|task| task.id.as_str())
            )?;
            let frame = String::from_utf8_lossy(&frame);
            if screen.width >= 100 {
                let start = index.saturating_sub(5);
                let mut rail = vec![" FEATURE BACKLOG".to_owned(), " ────────────────────".to_owned()];
                for (position, feature) in monitor.features.iter().enumerate().skip(start).take(11) {
                    let marker = if position == index { '▸' } else { ' ' };
                    rail.push(format!("{marker} {}", feature.slug));
                }
                for (row, line) in frame.lines().enumerate() {
                    let entry = fit(rail.get(row).map_or("", String::as_str), 22);
                    let padding = " ".repeat(22 - entry.chars().count());
                    let entry = if entry.starts_with('▸') || row == 0 {
                        screen.accent(&entry)
                    } else {
                        screen.muted(&entry)
                    };
                    writeln!(out, " {entry}{padding} {}{line}", screen.muted("│"))?;
                }
            } else {
                write!(out, "{frame}")?;
            }
        } else {
            writeln!(out, " {}", screen.muted("Prerequisites → Task"))?;
            let first = page.min(tasks.len().saturating_sub(1) / PAGE_SIZE) * PAGE_SIZE;
            let end = (first + PAGE_SIZE).min(tasks.len());
            for row in 0..PAGE_SIZE {
                if let Some(task) = tasks.get(first + row) {
                    let (label, style) = task.badge();
                    let dependencies = if task.dependencies.is_empty() {
                        "·".into()
                    } else {
                        task.dependencies.join(" + ")
                    };
                    let owner = if task.owner.is_empty() {
                        String::new()
                    } else {
                        format!(" · {}", task.owner)
                    };
                    let task_node = format!("[{}{owner}] {}", task.id, task.title);
                    let links_width = (screen.width / 4).clamp(4, 24);
                    let links = fit(&dependencies, links_width);
                    let padding = " ".repeat(links_width - links.chars().count());
                    let graph = format!("{padding}{links} ─▶ {task_node}");
                    writeln!(out, " {} {}", screen.paint(style, &format!("{label:<7}")), fit(&graph, screen.width - 10))?;
                } else if row == 0 {
                    writeln!(out, " {}", screen.muted("No tasks recorded for this feature"))?;
                } else {
                    writeln!(out)?;
                }
            }
            let position = if tasks.is_empty() { 0 } else { first + 1 };
            writeln!(out, " {}", screen.muted(&format!("{position}–{end} / {} tasks", tasks.len())))?;
        }
        let inspection = selected_task.map_or_else(|| "TASK INSPECTOR".to_owned(), |task| {
            format!("{} · {}", task.id, task.title)
        });
        writeln!(out, " {}", screen.accent(&fit(&inspection, width)))?;
        let metadata = selected_task.map_or_else(String::new, |task| {
            let dependencies = if task.dependencies.is_empty() { "—".into() } else { task.dependencies.join(", ") };
            format!("Owner {}   ·   After {}   ·   Attempts {}/3", task.owner, dependencies, task.attempts)
        });
        writeln!(out, " {}", screen.muted(&fit(&metadata, width)))?;
        writeln!(out, " {}", fit("T1 Task   [/] Feature   n/p Page   f Follow   m Agents", width))
    }

    pub(crate) fn from_file(project: &Path) -> io::Result<String> {
        fs::read_to_string(project.join("docs/project/status.yaml"))
    }

    pub(crate) fn maximum_page(&self, selected: Option<usize>, screen: &Screen) -> usize {
        let width = screen.width;
        self.features.get(self.feature_index(selected)).map_or(0, |feature| {
            if width >= graph::MIN_WIDTH {
                graph::Graph::new(&feature.tasks, graph_width(width), screen.height).page_count() - 1
            } else {
                feature.tasks.len().saturating_sub(1) / PAGE_SIZE
            }
        })
    }

    pub(crate) fn task_page(&self, selected: Option<usize>, screen: &Screen, id: &str) -> Option<usize> {
        let tasks = &self.features.get(self.feature_index(selected))?.tasks;
        if screen.width >= graph::MIN_WIDTH {
            graph::Graph::new(tasks, graph_width(screen.width), screen.height).task_page(id)
        } else {
            tasks.iter().position(|task| task.id.eq_ignore_ascii_case(id)).map(|index| index / PAGE_SIZE)
        }
    }

    pub(crate) fn from_source(source: &io::Result<String>) -> Self {
        source.as_ref().map(|source| parse(source)).unwrap_or_default()
    }
}

fn graph_width(width: usize) -> usize {
    if width >= 100 { width - 25 } else { width }
}

fn pipeline(feature: &Feature) -> String {
    let mut stages = vec![
        ("requirements", "Yêu cầu"),
        ("design", "Thiết kế"),
        ("test-design", "Kế hoạch test"),
        ("build", "Build"),
        ("test-report", "Báo cáo"),
        ("release", "PR"),
        ("done", "Hoàn tất"),
    ];
    if feature.has_ui == Some(true) || feature.phase == "ux" {
        stages.insert(1, ("ux", "UX"));
    }
    let stages = stages.into_iter().map(|(key, label)| {
        if feature.phase == key { format!("[{label}]") } else { label.to_owned() }
    }).collect::<Vec<_>>().join(" → ");
    format!("PIPELINE  {stages}")
}

fn fit(text: &str, width: usize) -> String {
    let text = display_text(text).replace(['\n', '\t'], " ");
    if text.chars().count() <= width {
        return text;
    }
    let end = text.chars().take(width.saturating_sub(1)).collect::<String>();
    format!("{end}…")
}
