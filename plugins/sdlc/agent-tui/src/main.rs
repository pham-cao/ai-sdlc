mod activity;
mod context;
mod monitor;
mod screen;
mod terminal;
mod web;

use std::env;
use std::fs;
use std::io::{self, BufRead, IsTerminal, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::Duration;

struct Agent {
    name: String,
    path: PathBuf,
    metadata: String,
}

impl Agent {
    fn field(&self, key: &str) -> Option<&str> {
        self.metadata.lines().find_map(|line| {
            let (name, value) = line.split_once(':')?;
            (name == key).then_some(value.trim())
        })
    }

    fn values(&self, key: &str) -> Vec<&str> {
        let label = format!("{key}:");
        match self.field(key) {
            Some("") => self
                .metadata
                .lines()
                .skip_while(|line| line.trim_end() != label)
                .skip(1)
                .map_while(|line| line.strip_prefix("  - "))
                .collect(),
            Some(value) => value.split(',').map(str::trim).collect(),
            None => Vec::new(),
        }
    }
}

fn load_agents(directory: &Path) -> io::Result<Vec<Agent>> {
    let mut agents = Vec::new();
    for entry in fs::read_dir(directory)? {
        let path = entry?.path();
        if path.extension().and_then(|value| value.to_str()) != Some("md") || !path.is_file() {
            continue;
        }
        let source = fs::read_to_string(&path)
            .map_err(|err| io::Error::new(err.kind(), format!("{}: {err}", path.display())))?;
        let mut lines = source.trim_start_matches('\u{feff}').lines();
        let metadata = if lines.next() == Some("---") {
            let mut metadata = Vec::new();
            loop {
                match lines.next() {
                    Some("---") => break metadata.join("\n"),
                    Some(line) => metadata.push(line),
                    None => break String::new(),
                }
            }
        } else {
            String::new()
        };
        let name = path.file_stem().unwrap().to_string_lossy().into_owned();
        agents.push(Agent { name, path, metadata });
    }
    agents.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(agents)
}

fn matching_agents<'a>(agents: &'a [Agent], query: &str) -> Vec<&'a Agent> {
    let query = query.to_lowercase();
    agents
        .iter()
        .filter(|agent| agent.name.to_lowercase().contains(&query))
        .collect()
}

fn display_text(text: &str) -> String {
    text.chars()
        .filter(|character| !character.is_control() || matches!(character, '\n' | '\t'))
        .collect()
}

fn edit(path: &Path) -> io::Result<()> {
    let editor = env::var_os("VISUAL")
        .filter(|value| !value.is_empty())
        .or_else(|| env::var_os("EDITOR").filter(|value| !value.is_empty()))
        .unwrap_or_else(|| "vi".into());
    let status = Command::new(editor).arg(path.canonicalize()?).status()?;
    if status.success() {
        Ok(())
    } else {
        Err(io::Error::other(format!("Editor exited with {status}")))
    }
}

fn run(directory: &Path) -> io::Result<()> {
    let stdin = io::stdin();

    let stdout = io::stdout();
    let interactive = stdout.is_terminal() && stdin.is_terminal();
    let can_redraw = interactive && !env::var_os("TERM").is_some_and(|term| term == "dumb");
    let mut query = String::new();
    let mut agents = load_agents(directory)?;
    let mut selected: Option<usize> = None;
    let mut cursor = 0;
    let mut message: Option<String> = None;
    let project = env::current_dir()?;
    let mut activity;
    let mut monitoring = false;
    let mut feature = None;
    let mut page = 0;
    let mut task_id = String::new();
    let (request, requested) = mpsc::channel::<()>();
    let (response, input) = mpsc::channel();
    thread::spawn(move || {
        let mut lines = stdin.lock().lines();
        while requested.recv().is_ok() {
            let line = lines.next().transpose();
            let finished = !matches!(&line, Ok(Some(_)));
            if response.send(line).is_err() || finished {
                break;
            }
        }
    });

    loop {
        let visible = matching_agents(&agents, &query);
        let (width, height) = if interactive { screen::terminal_size() } else { (72, 30) };
        let screen = screen::Screen {
            width,
            height,
            color: can_redraw && env::var_os("NO_COLOR").is_none(),
        };
        let render = |activity: &activity::Activity, status: &io::Result<String>| -> io::Result<Vec<u8>> {
            let mut frame = Vec::new();
            if monitoring {
                monitor::Monitor::draw(status, &screen, &mut frame, feature, page, &task_id)?;
            } else {
                screen.draw(&mut frame, &visible, agents.len(), &query, selected, cursor, activity)?;
            }
            Ok(frame)
        };
        let read_status = || {
            if monitoring {
                monitor::Monitor::from_file(&project)
            } else {
                Ok(String::new())
            }
        };
        let mut status = read_status();
        activity = activity::Activity::read(&project);
        {
            let mut output = stdout.lock();
            if can_redraw {
                write!(output, "\x1b[2J\x1b[H")?;
            }
            output.write_all(&render(&activity, &status)?)?;
            if let Some(text) = message.take() {
                writeln!(output, "{}", display_text(&text))?;
            }
            write!(output, " ❯ ")?;
            output.flush()?;
        }

        if request.send(()).is_err() {
            return Ok(());
        }
        let line = loop {
            let result = if can_redraw {
                input.recv_timeout(Duration::from_millis(250))
            } else {
                input.recv().map_err(|_| RecvTimeoutError::Disconnected)
            };
            match result {
                Ok(line) => break line?,
                Err(RecvTimeoutError::Disconnected) => return Ok(()),
                Err(RecvTimeoutError::Timeout) => {
                    let updated = activity::Activity::read(&project);
                    let next_status = read_status();
                    let changed = match (&status, &next_status) {
                        (Ok(old), Ok(new)) => old != new,
                        (Err(old), Err(new)) => old.kind() != new.kind(),
                        _ => true,
                    };
                    if changed || (!monitoring && updated != activity) {
                        let frame = render(&updated, &next_status)?;
                        let mut output = stdout.lock();
                        // Repaint above the prompt while leaving canonical input echo intact.
                        write!(output, "\x1b7\x1b[H")?;
                        for row in frame.split_inclusive(|&byte| byte == b'\n') {
                            output.write_all(&row[..row.len() - 1])?;
                            write!(output, "\x1b[K\r\n")?;
                        }
                        write!(output, "\x1b8")?;
                        output.flush()?;
                        activity = updated;
                        status = next_status;
                    }
                }
            }
        };
        let Some(line) = line else { return Ok(()) };
        let command = line.trim();
        if command == "q" {
            return Ok(());
        }
        if command == "m" {
            monitoring = !monitoring;
            continue;
        }
        if monitoring {
            let tasks = monitor::Monitor::from_source(&status);
            match command {
                "[" | "]" => {
                    feature = Some(tasks.move_feature(feature, command == "]"));
                    page = 0;
                    task_id.clear();
                }
                "f" => {
                    feature = None;
                    page = 0;
                    task_id.clear();
                }
                "n" => page = (page + 1).min(tasks.maximum_page(feature, &screen)),
                "p" => page = page.saturating_sub(1),
                value if !value.is_empty() => {
                    if let Some(task_page) = tasks.task_page(feature, &screen, value) {
                        task_id = value.to_owned();
                        page = task_page;
                    }
                }
                _ => {}
            }
            continue;
        }
        if let Some(index) = selected {
            match command {
                "" => selected = None,
                "e" if interactive => match edit(&visible[index].path) {
                    Ok(()) => {
                        let path = visible[index].path.clone();
                        match load_agents(directory) {
                            Ok(updated) => {
                                agents = updated;
                                selected = matching_agents(&agents, &query)
                                    .iter()
                                    .position(|agent| agent.path == path);
                            }
                            Err(err) => message = Some(format!("Reload failed: {err}")),
                        }
                    }
                    Err(err) => message = Some(format!("Cannot open editor: {err}")),
                },
                "e" => message = Some("Editing requires an interactive terminal.".into()),
                _ => message = Some("Press Enter to go back, or enter e to edit.".into()),
            }
        } else if let Some(filter) = command.strip_prefix('/') {
            query = filter.trim().into();
            cursor = 0;
        } else if command == "r" {
            match load_agents(directory) {
                Ok(updated) => {
                    agents = updated;
                    cursor = 0;
                }
                Err(err) => message = Some(format!("Reload failed: {err}")),
            }
        } else if command == "j" {
            cursor = (cursor + 1).min(visible.len().saturating_sub(1));
        } else if command == "k" {
            cursor = cursor.saturating_sub(1);
        } else if command.is_empty() {
            selected = (cursor < visible.len()).then_some(cursor);
        } else if let Ok(number) = command.parse::<usize>() {
            selected = number.checked_sub(1).filter(|index| *index < visible.len());
            if let Some(index) = selected {
                cursor = index;
            } else {
                message = Some("Choose a number from the current list.".into());
            }
        } else if !command.is_empty() {
            message = Some("Enter an agent number or /query to filter.".into());
        }
    }
}

fn default_directory() -> Option<PathBuf> {
    let current = env::current_dir().ok();
    let executable = env::current_exe().ok();
    current
        .iter()
        .chain(executable.iter())
        .flat_map(|path| path.ancestors())
        .flat_map(|path| [path.join("plugins/sdlc"), path.to_path_buf()])
        .find(|path| path.join(".claude-plugin/plugin.json").is_file() && path.join("agents").is_dir())
        .map(|path| path.join("agents"))
}

fn main() -> ExitCode {
    const USAGE: &str = "Usage: sdlc-agents [--web] [AGENTS_DIR]";
    let mut args = env::args_os().skip(1);
    let mut first = args.next();
    let web_mode = first.as_deref().is_some_and(|arg| arg == "--web");
    if web_mode {
        first = args.next();
    }
    if args.next().is_some() {
        eprintln!("{USAGE}");
        return ExitCode::FAILURE;
    }
    if first.as_deref().is_some_and(|arg| arg == "--help" || arg == "-h") {
        println!("{USAGE}");
        return ExitCode::SUCCESS;
    }
    let Some(directory) = first.map(PathBuf::from).or_else(default_directory) else {
        eprintln!("Cannot locate the plugin agents directory. {USAGE}");
        return ExitCode::FAILURE;
    };
    let result = if web_mode { web::serve(&directory) } else { run(&directory) };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("{}: {err}", directory.display());
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_and_filters_bundled_agents() {
        let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("../agents");
        let agents = load_agents(&directory).unwrap();
        let results = matching_agents(&agents, "QA-TEST-PLANNER");
        assert_eq!(results.len(), 1);
        let agent = results[0];
        assert_eq!(agent.name, "qa-test-planner");
        assert!(agent.metadata.contains("model: sonnet"));
        assert!(agent.metadata.contains("skills:"));
    }
}
