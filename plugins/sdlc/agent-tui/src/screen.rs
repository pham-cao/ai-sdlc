use std::io::{self, Write};
use std::process::{Command, Stdio};

use crate::{activity::Activity, display_text, Agent};

pub(crate) fn terminal_size() -> (usize, usize) {
    let size = Command::new("stty")
        .arg("size")
        .stdin(Stdio::inherit())
        .stderr(Stdio::null())
        .output()
        .ok()
        .filter(|output| output.status.success())
        .and_then(|output| {
            let dimensions = String::from_utf8_lossy(&output.stdout);
            let mut dimensions = dimensions.split_whitespace();
            let height = dimensions.next()?.parse::<usize>().ok()?;
            let width = dimensions.next()?.parse::<usize>().ok()?;
            (width > 0 && height > 0).then_some((width, height))
        });
    let (width, height) = size.unwrap_or((80, 30));
    (width.clamp(20, 120), height)
}

pub(crate) struct Screen {
    pub width: usize,
    pub height: usize,
    pub color: bool,
}

impl Screen {
    pub(crate) fn paint(&self, style: &str, value: &str) -> String {
        if self.color {
            format!("\x1b[{style}m{value}\x1b[0m")
        } else {
            value.to_owned()
        }
    }

    pub(crate) fn accent(&self, value: &str) -> String {
        self.paint("1;38;2;255;106;61", value)
    }

    pub(crate) fn muted(&self, value: &str) -> String {
        self.paint("38;5;248", value)
    }

    pub(crate) fn key(&self, key: &str) -> String {
        self.paint("1;7", &format!(" {key} "))
    }

    pub(crate) fn draw(
        &self,
        out: &mut impl Write,
        agents: &[&Agent],
        total: usize,
        query: &str,
        selected: Option<usize>,
        cursor: usize,
        activity: &Activity,
    ) -> io::Result<()> {
        let rule = self.muted(&"─".repeat(self.width.saturating_sub(2)));
        writeln!(
            out,
            " {}  {}   {}",
            self.key("SDLC"),
            self.accent("AGENT REGISTRY"),
            self.muted(&format!("{}/{total} agents", agents.len())),
        )?;
        writeln!(out, " {}", self.accent(&format!("LIVE   {} running", activity.running())))?;
        writeln!(out, " {rule}")?;
        let shown = agents.get(selected.unwrap_or(cursor)).copied();
        let split = self.width >= 76 && shown.is_some();
        let list_width = if split { 29 } else { self.width.saturating_sub(2) };
        let detail_width = if split {
            self.width - list_width - 6
        } else {
            list_width
        };

        let list_title = format!("AGENTS  {}/{total}", agents.len());
        let mut list = vec![self.accent(&pad(&list_title, list_width))];
        let filter = if query.is_empty() {
            "Filter  /".to_owned()
        } else {
            format!("Filter  /{}", display_text(query).replace('\t', " "))
        };
        list.push(self.muted(&pad(&filter, list_width)));
        list.push(" ".repeat(list_width));
        if agents.is_empty() {
            list.push(pad("No matching agents", list_width));
        }
        for (index, agent) in agents.iter().enumerate() {
            let active = index == selected.unwrap_or(cursor);
            let marker = if active { '▸' } else { ' ' };
            let label = format!(
                "{marker} {:>2}  {}  {}",
                index + 1,
                display_text(&agent.name),
                activity.label(&agent.name),
            );
            let label = pad(&label, list_width);
            list.push(if active { self.paint("1;38;5;215;48;5;235", &label) } else { label });
        }

        let detail = shown.map(|agent| self.details(agent, detail_width, selected.is_some(), activity));
        if selected.is_none() && self.width >= 76 && shown.is_some() {
            self.dashboard(out, agents, total, query, cursor, activity)?;
        } else if split {
            let detail = detail.unwrap_or_default();
            let blank = " ".repeat(list_width);
            let divider = self.muted("│");
            for index in 0..list.len().max(detail.len()) {
                let left = list.get(index).unwrap_or(&blank);
                let right = detail.get(index).map_or("", String::as_str);
                writeln!(out, " {left} {divider}  {right}")?;
            }
        } else {
            let rows = if selected.is_some() { detail.unwrap_or_default() } else { list };
            for row in rows {
                writeln!(out, " {row}")?;
            }
        }

        writeln!(out, " {rule}")?;
        if selected.is_some() {
            writeln!(out, " {} Edit   {} Back   {} Quit", self.key("e"), self.key("Enter"), self.key("q"))
        } else {
            writeln!(
                out,
                " {} Move  {} Open  {} Filter  {} Reload  {} Monitor  {} Quit",
                self.key("j/k"),
                self.key("Enter"),
                self.key("/"),
                self.key("r"),
                self.key("m"),
                self.key("q"),
            )
        }
    }

    fn dashboard(
        &self,
        out: &mut impl Write,
        agents: &[&Agent],
        total: usize,
        query: &str,
        cursor: usize,
        activity: &Activity,
    ) -> io::Result<()> {
        let rail_width = 24;
        let columns = if self.width >= 103 { 3 } else { 2 };
        let card_width = (self.width - rail_width - 4) / columns - 1;
        let focused = agents[cursor];
        let specialists = agents.iter().filter(|agent| agent.name.starts_with("qa-")).count();
        let mut rail = vec![
            self.accent(" REGISTRY"),
            self.muted(&"─".repeat(rail_width)),
            self.paint("1;38;5;215", &format!(" {:02} / {total:02}", agents.len())),
            format!(" {} core roles", agents.len() - specialists),
            format!(" {specialists} QA specialists"),
            String::new(),
            self.accent(" FILTER"),
            self.muted(&pad(&format!(" /{}", display_text(query).replace('\t', " ")), rail_width)),
            String::new(),
            self.accent(" FOCUS"),
            self.paint("1", &format!(" {}", display_text(&focused.name))),
        ];
        if let Some(description) = focused.field("description") {
            rail.extend(
                wrap(&display_text(description), rail_width - 2)
                    .into_iter()
                    .take(5)
                    .map(|row| self.muted(&format!(" {row}"))),
            );
        }

        let page_size = columns * 3;
        let first = cursor / page_size * page_size;
        let end = (first + page_size).min(agents.len());
        let mut row_index = 0;
        for (group, chunk) in agents[first..end].chunks(columns).enumerate() {
            let cards: Vec<_> = chunk
                .iter()
                .enumerate()
                .map(|(offset, agent)| {
                    let index = first + group * columns + offset;
                    self.card(agent, index, index == cursor, card_width, activity)
                })
                .collect();
            for line in 0..3 {
                let left = rail.get(row_index).map_or("", String::as_str);
                let junction = if line == 1 && group == (cursor - first) / columns {
                    self.accent("├─")
                } else {
                    self.muted("│ ")
                };
                let right = cards.iter().map(|card| card[line].as_str()).collect::<Vec<_>>();
                writeln!(out, " {}{junction} {}", self.rail_cell(left, rail_width), right.join(" "))?;
                row_index += 1;
            }
        }
        for left in rail.iter().skip(row_index) {
            writeln!(out, " {}{}", self.rail_cell(left, rail_width), self.muted("│"))?;
        }
        writeln!(
            out,
            " {}   {}  {}",
            self.muted(&format!("{:02}–{:02} / {:02}", first + 1, end, agents.len())),
            self.muted("Tools/Skills"),
            self.muted("RUN running · END finished"),
        )
    }

    fn rail_cell(&self, cell: &str, width: usize) -> String {
        // Rail rows contain at most one style prefix and suffix.
        let text = if cell.starts_with("\x1b[") {
            cell.split_once('m')
                .and_then(|(_, value)| value.strip_suffix("\x1b[0m"))
                .unwrap_or(cell)
        } else {
            cell
        };
        if text.chars().count() > width {
            return pad(text, width);
        }
        format!("{cell}{}", " ".repeat(width - text.chars().count()))
    }

    fn card(&self, agent: &Agent, index: usize, active: bool, width: usize, activity: &Activity) -> [String; 3] {
        let marker = if active { '▸' } else { ' ' };
        let label = format!("{marker}{:02} {}", index + 1, display_text(&agent.name));
        let model = display_text(agent.field("model").unwrap_or("default"));
        let tools = agent.values("tools").len();
        let skills = agent.values("skills").len();
        let state = activity.label(&agent.name);
        let metadata = format!(" {state} {model} {tools:02}/{skills:02}");
        let text = pad(&metadata, width - 2);
        let metadata = if state.starts_with("RUN") { self.accent(&text) } else { self.muted(&text) };
        let edge = |value: &str| {
            if active { self.accent(value) } else { self.paint("38;5;242", value) }
        };
        let header = pad(&label, width - 2);
        let header = if active {
            self.paint("1;38;5;215;48;5;235", &header)
        } else {
            self.paint("1;48;5;236", &header)
        };
        [
            format!("{}{header}{}", edge("┌"), edge("┐")),
            format!("{}{metadata}{}", edge("│"), edge("│")),
            edge(&format!("└{}┘", "─".repeat(width - 2))),
        ]
    }

    fn details(&self, agent: &Agent, width: usize, expanded: bool, activity: &Activity) -> Vec<String> {
        let name = display_text(&agent.name);
        let model = agent.field("model").unwrap_or("default");
        let mut rows = vec![
            self.accent(if expanded { "INSPECTOR" } else { "PREVIEW" }),
            String::new(),
            self.paint("1", pad(&name, width).trim_end()),
            self.muted(&format!("Model  {}    {}", display_text(model), activity.label(&agent.name))),
            String::new(),
        ];
        if let Some(description) = agent.field("description") {
            rows.extend(wrap(&display_text(description), width));
        }
        for (key, title) in [("tools", "TOOLS"), ("skills", "SKILLS")] {
            rows.push(String::new());
            rows.push(self.accent(title));
            let values = agent.values(key);
            if values.is_empty() {
                rows.push(self.muted("—"));
            } else if expanded {
                rows.extend(wrap(&display_text(&values.join(", ")), width));
            } else {
                rows.push(format!("{} configured", values.len()));
            }
        }
        if expanded {
            rows.push(String::new());
            rows.push(self.muted("SOURCE"));
            rows.extend(wrap(&display_text(&agent.path.display().to_string()), width));
        }
        rows
    }
}

fn pad(text: &str, width: usize) -> String {
    let length = text.chars().count();
    if length <= width {
        return format!("{text}{}", " ".repeat(width - length));
    }
    if width == 0 {
        return String::new();
    }
    format!("{}…", text.chars().take(width - 1).collect::<String>())
}

fn wrap(text: &str, width: usize) -> Vec<String> {
    let mut rows = Vec::new();
    let mut row = String::new();
    let width = width.max(1);
    for word in text.split_whitespace() {
        if row.chars().count() + word.chars().count() + usize::from(!row.is_empty()) > width
            && !row.is_empty()
        {
            rows.push(std::mem::take(&mut row));
        }
        if !row.is_empty() {
            row.push(' ');
        }
        for character in word.chars() {
            if row.chars().count() == width {
                rows.push(std::mem::take(&mut row));
            }
            row.push(character);
        }
    }
    if !row.is_empty() {
        rows.push(row);
    }
    rows
}
