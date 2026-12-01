use std::collections::HashMap;
use std::io::{self, Write};

use super::{fit, Task};
use crate::screen::Screen;

const CARD_GAP: usize = 4;
pub(super) const MIN_WIDTH: usize = 56;

pub(super) struct Graph<'a> {
    rows: Vec<Vec<&'a Task>>,
    per_page: usize,
    horizontal: bool,
}

impl<'a> Graph<'a> {
    pub(super) fn new(tasks: &'a [Task], width: usize, height: usize) -> Self {
        let mut levels = HashMap::new();
        let mut layers: Vec<Vec<&Task>> = Vec::new();
        let mut remaining: Vec<_> = tasks.iter().collect();
        // Schedule only whose known dependencies already have a level. Keep
        // each pass separate so ordering does not depend on the YAML row order.
        while !remaining.is_empty() {
            let (ready, waiting): (Vec<_>, Vec<_>) = remaining.into_iter().partition(|task| {
                task.dependencies.iter().all(|id| {
                    levels.contains_key(id.as_str()) || !tasks.iter().any(|task| task.id == *id)
                })
            });
            if ready.is_empty() {
                // Cyclic tasks still get cards, with their dependencies listed.
                layers.push(waiting);
                break;
            }
            for task in &ready {
                let level = task.dependencies.iter()
                    .filter_map(|id| levels.get(id.as_str()).map(|level| level + 1))
                    .max().unwrap_or(0);
                if layers.len() <= level {
                    layers.resize_with(level + 1, Vec::new);
                }
                layers[level].push(*task);
                levels.insert(task.id.as_str(), level);
            }
            remaining = waiting;
        }
        let horizontal = width >= 75;
        let lanes = if horizontal { (height.saturating_sub(12) / 4).clamp(1, 3) } else { 2 };
        let per_page = if horizontal {
            if width >= 90 { 4 } else { 3 }
        } else {
            (height.saturating_sub(12) / 4).clamp(1, 4)
        };
        let rows = layers.iter()
            .flat_map(|layer| layer.chunks(lanes).map(<[_]>::to_vec))
            .collect();
        Self { rows, per_page, horizontal }
    }

    pub(super) fn page_count(&self) -> usize {
        self.rows.len().div_ceil(self.per_page).max(1)
    }

    pub(super) fn task_page(&self, id: &str) -> Option<usize> {
        self.rows.iter().position(|row| row.iter().any(|task| task.id.eq_ignore_ascii_case(id)))
            .map(|index| index / self.per_page)
    }

    pub(super) fn draw(&self, screen: &Screen, out: &mut impl Write, page: usize, selected: Option<&str>) -> io::Result<()> {
        let page = page.min(self.page_count() - 1);
        let first = page * self.per_page;
        let rows = &self.rows[first..(first + self.per_page).min(self.rows.len())];
        if self.horizontal {
            self.draw_horizontal(screen, out, rows, selected)?;
        } else {
            self.draw_vertical(screen, out, rows, selected)?;
        }
        writeln!(out, " {}", screen.muted(&format!(
            "TASK GRAPH {}/{}   ·   After = prerequisites", page + 1, self.page_count()
        )))
    }

    fn draw_vertical(&self, screen: &Screen, out: &mut impl Write, rows: &[Vec<&Task>], selected: Option<&str>) -> io::Result<()> {
        let width = screen.width - 2;
        let lanes = rows.iter().map(Vec::len).max().unwrap_or(1);
        let card_width = ((width - CARD_GAP * (lanes - 1)) / lanes).min(58);
        let row_width = |count| if count == 1 { width.min(58) } else { card_width };
        let positions = |count: usize| {
            let card_width = row_width(count);
            let occupied = count * card_width + count.saturating_sub(1) * CARD_GAP;
            let start = (width - occupied) / 2;
            (0..count).map(|lane| start + lane * (card_width + CARD_GAP)).collect::<Vec<_>>()
        };

        for index in 0..self.per_page {
            let Some(tasks) = rows.get(index) else {
                if rows.is_empty() && index == 0 {
                    writeln!(out, " {}", screen.muted("No tasks recorded for this feature"))?;
                    writeln!(out, "\n\n")?;
                } else {
                    writeln!(out, "\n\n\n")?;
                }
                continue;
            };
            let starts = positions(tasks.len());
            let card_width = row_width(tasks.len());
            for part in 0..3 {
                let mut line = String::new();
                let mut offset = 0;
                for (task, start) in tasks.iter().zip(starts.iter().copied()) {
                    line.push_str(&" ".repeat(start - offset));
                    line.push_str(&card(screen, task, card_width, part, selected == Some(task.id.as_str())));
                    offset = start + card_width;
                }
                writeln!(out, " {line}")?;
            }
            let mut wire = vec![0; width];
            if let Some(next) = rows.get(index + 1) {
                for (target, next_start) in next.iter().zip(positions(next.len())) {
                    for (source, start) in tasks.iter().zip(starts.iter().copied()) {
                        if target.dependencies.contains(&source.id) {
                            connect(&mut wire, start + card_width / 2, next_start + row_width(next.len()) / 2);
                        }
                    }
                }
            }
            let line = wire.into_iter().map(glyph).collect::<String>();
            writeln!(out, " {}", screen.muted(line.trim_end()))?;
        }
        Ok(())
    }

    fn draw_horizontal(&self, screen: &Screen, out: &mut impl Write, columns: &[Vec<&Task>], selected: Option<&str>) -> io::Result<()> {
        let width = screen.width - 2;
        let gap = 5;
        let card_width = (width - gap * (self.per_page - 1)) / self.per_page;
        let x = |column| column * (card_width + gap);
        let height = (screen.height.saturating_sub(12) / 4).clamp(1, 3) * 4;
        let y = |lane, count| (height - count * 4) / 2 + lane * 4;
        let mut segments = vec![vec![0; height]; width];
        for (column, pair) in columns.windows(2).enumerate() {
            for (from, source) in pair[0].iter().enumerate() {
                for (to, target) in pair[1].iter().enumerate() {
                    if !target.dependencies.contains(&source.id) {
                        continue;
                    }
                    let from = y(from, pair[0].len()) + 1;
                    let to = y(to, pair[1].len()) + 1;
                    let start = x(column) + card_width;
                    let end = x(column + 1);
                    let bend = start + 1;
                    for wire in &mut segments[start..bend] {
                        wire[from] |= UP | DOWN;
                    }
                    connect(&mut segments[bend], from, to);
                    segments[bend][from] |= UP;
                    segments[bend][to] |= DOWN;
                    for wire in &mut segments[bend + 1..end] {
                        wire[to] |= UP | DOWN;
                    }
                    segments[end - 1][to] |= 16;
                }
            }
        }
        for row in 0..height {
            let mut line = String::new();
            let mut offset = 0;
            let wire = |start, end| -> String {
                segments[start..end].iter().map(|segment: &Vec<u8>| horizontal_glyph(segment[row])).collect()
            };
            for (column, tasks) in columns.iter().enumerate() {
                for (lane, task) in tasks.iter().enumerate() {
                    let start_row = y(lane, tasks.len());
                    if row >= start_row && row < start_row + 3 {
                        let start = x(column);
                        line.push_str(&screen.muted(&wire(offset, start)));
                        line.push_str(&card(screen, task, card_width, row - start_row, selected == Some(task.id.as_str())));
                        offset = start + card_width;
                    }
                }
            }
            line.push_str(&screen.muted(wire(offset, width).trim_end()));
            if columns.is_empty() && row == 0 {
                line = screen.muted("No tasks recorded for this feature");
            }
            writeln!(out, " {line}")?;
        }
        Ok(())
    }
}

const UP: u8 = 1;
const DOWN: u8 = 2;
const LEFT: u8 = 4;
const RIGHT: u8 = 8;

fn connect(wire: &mut [u8], source: usize, target: usize) {
    wire[source] |= UP;
    wire[target] |= DOWN;
    let left = source.min(target);
    let right = source.max(target);
    for column in left..right {
        wire[column] |= RIGHT;
        wire[column + 1] |= LEFT;
    }
}

fn glyph(mask: u8) -> char {
    const GLYPHS: [char; 16] = [
        ' ', '│', '▼', '▼', '─', '┘', '┐', '┤',
        '─', '└', '┌', '├', '─', '┴', '┬', '┼',
    ];
    GLYPHS[usize::from(mask)]
}

fn horizontal_glyph(mask: u8) -> char {
    if mask & 16 != 0 {
        return '▶';
    }
    let rotated = ((mask & UP) << 2)
        | ((mask & DOWN) << 2)
        | ((mask & LEFT) >> 2)
        | ((mask & RIGHT) >> 2);
    match rotated {
        DOWN => '─',
        _ => glyph(rotated),
    }
}

fn card(screen: &Screen, task: &Task, width: usize, part: usize, selected: bool) -> String {
    let (status, style) = task.badge();
    let inside = width - 2;
    let pending = task.state == "todo";
    let border = if pending { "┄" } else { "─" };
    let label_style = if selected && task.state != "doing" { "1;38;2;232;232;230" } else { style };
    match part {
        0 => {
            let label = format!("{}{} ", if selected { "▸ " } else { "─ " }, task.id);
            let id = fit(&label, inside - status.len() - 3);
            let rule = border.repeat(inside - id.chars().count() - status.len() - 2);
            screen.paint(label_style, &format!("┌{id}{rule} {status} ┐"))
        }
        1 => {
            let title = fit(&format!(" {}", task.title), inside);
            let padding = " ".repeat(inside - title.chars().count());
            if task.state == "doing" {
                screen.paint(style, &format!("│{title}{padding}│"))
            } else {
                format!(
                    "{}{}{}",
                    screen.paint(style, "│"),
                    screen.paint("38;5;252", &format!("{title}{padding}")),
                    screen.paint(style, "│"),
                )
            }
        }
        _ => {
            let dependencies = if task.dependencies.is_empty() {
                String::new()
            } else {
                fit(&format!("─ After {} ", task.dependencies.join(", ")), inside)
            };
            let rule = border.repeat(inside - dependencies.chars().count());
            screen.paint(style, &format!("└{dependencies}{rule}┘"))
        }
    }
}
