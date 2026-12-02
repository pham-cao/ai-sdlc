use std::fs;
use std::io::{self, BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use serde_json::{json, Value};

use crate::{activity::Activity, load_agents, monitor::Monitor};

pub(crate) fn serve(agents: &Path) -> io::Result<()> {
    let project = std::env::current_dir()?;
    let listener = TcpListener::bind(("127.0.0.1", 8765))?;
    println!("Night Shift → http://{}", listener.local_addr()?);
    let host = listener.local_addr()?.to_string();
    for connection in listener.incoming() {
        match connection {
            Ok(mut stream) => {
                let _ = handle(&mut stream, &host, &project, agents);
            }
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

fn handle(stream: &mut TcpStream, host: &str, project: &Path, agents: &Path) -> io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(1)))?;
    stream.set_write_timeout(Some(Duration::from_secs(1)))?;
    let mut reader = BufReader::new(&mut *stream);
    let mut request = String::new();
    reader.read_line(&mut request)?;
    let mut valid_host = false;
    for _ in 0..64 {
        let mut header = String::new();
        if reader.read_line(&mut header)? == 0 || header.trim().is_empty() {
            break;
        }
        if let Some((name, value)) = header.split_once(':') {
            if name.eq_ignore_ascii_case("host") {
                valid_host = value.trim() == host;
            }
        }
    }
    let mut request = request.split_whitespace();
    if !valid_host {
        return respond(stream, "403 Forbidden", "text/plain", "Open the dashboard via its printed local URL.");
    }
    let method = request.next();
    let target = request.next().unwrap_or("/");
    let (route, query) = target.split_once('?').unwrap_or((target, ""));
    let selected = query.strip_prefix("path=").and_then(decode).map(PathBuf::from);
    if method != Some("GET") {
        return respond(stream, "405 Method Not Allowed", "text/plain", "Unsupported method.");
    }
    match route {
        "/" => respond(stream, "200 OK", "text/html; charset=utf-8", include_str!("../web/index.html")),
        "/dashboard.js" => respond(stream, "200 OK", "text/javascript; charset=utf-8", include_str!("../web/dashboard.js")),
        "/runtime.js" => respond(stream, "200 OK", "text/javascript; charset=utf-8", include_str!("../web/runtime.js")),
        "/api/repos" => {
            let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| project.to_owned());
            let directory = selected.as_deref().unwrap_or(&home);
            send_json(stream, browse(directory, &home, project))
        }
        "/api/status" => {
            let directory = selected.as_deref().unwrap_or(project);
            send_json(stream, snapshot(directory, agents))
        }
        _ => respond(stream, "404 Not Found", "text/plain", "Not found."),
    }
}

fn respond(stream: &mut TcpStream, status: &str, content: &str, body: &str) -> io::Result<()> {
    write!(stream, "HTTP/1.1 {status}\r\nContent-Type: {content}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nCross-Origin-Resource-Policy: same-origin\r\nX-Frame-Options: DENY\r\nConnection: close\r\n\r\n{body}", body.len())
}

fn send_json(stream: &mut TcpStream, result: io::Result<Value>) -> io::Result<()> {
    let (status, payload) = match result {
        Ok(value) => ("200 OK", value),
        Err(error) => ("400 Bad Request", json!({ "error": error.to_string() })),
    };
    respond(stream, status, "application/json; charset=utf-8", &payload.to_string())
}

fn decode(query: &str) -> Option<String> {
    let mut bytes = query.bytes();
    let mut decoded = Vec::new();
    while let Some(byte) = bytes.next() {
        if byte == b'%' {
            let high = (bytes.next()? as char).to_digit(16)?;
            let low = (bytes.next()? as char).to_digit(16)?;
            decoded.push((high * 16 + low) as u8);
        } else {
            decoded.push(byte);
        }
    }
    String::from_utf8(decoded).ok()
}

fn is_repo(path: &Path) -> bool {
    path.join(".git").exists() || path.join("docs/project/status.yaml").is_file()
}

fn browse(path: &Path, home: &Path, project: &Path) -> io::Result<Value> {
    let path = path.canonicalize()?;
    let mut directories = fs::read_dir(&path)?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let path = entry.path();
            if name.starts_with('.') || !entry.file_type().ok()?.is_dir() {
                return None;
            }
            Some((name, is_repo(&path)))
        })
        .collect::<Vec<_>>();
    directories.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
    Ok(json!({
        "path": path, "parent": path.parent(), "home": home, "initial": project,
        "repo": is_repo(&path),
        "folders": directories.into_iter().map(|(name, repo)| json!({"path": path.join(&name), "name": name, "repo": repo})).collect::<Vec<_>>()
    }))
}

fn snapshot(directory: &Path, agents: &Path) -> io::Result<Value> {
    let directory = directory.canonicalize()?;
    if !is_repo(&directory) {
        return Err(io::Error::other("Thư mục chưa có Git hoặc docs/project/status.yaml."));
    }
    let status = Monitor::from_file(&directory);
    let found = status.is_ok();
    if let Err(error) = &status {
        if error.kind() != io::ErrorKind::NotFound {
            return Err(io::Error::other(error.to_string()));
        }
    }
    let project = Monitor::from_source(&status);
    let codex = project.uses_codex();
    let activity = Activity::read_for(&directory, Some(codex));
    let context = if codex {
        crate::context::read_codex(&directory)
    } else {
        crate::context::read(&directory, &activity)
    };
    let usage_limits = if codex { None } else { context.limits(&directory) };
    let agents = load_agents(agents)?.iter().map(|agent| json!({
        "name": agent.name,
        "model": if codex { activity.model(&agent.name).or(Some("Codex")) } else { agent.field("model") },
        "description": agent.field("description"),
        "activity": activity.label(&agent.name)
    })).collect::<Vec<_>>();
    let updated = fs::metadata(directory.join("docs/project/status.yaml"))
        .and_then(|metadata| metadata.modified()).ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|elapsed| elapsed.as_secs());
    Ok(json!({
        "path": directory,
        "repo": directory.file_name().and_then(|name| name.to_str()),
        "found": found,
        "project": project,
        "updated": updated,
        "agents": agents,
        "context": context,
        "usage_limits": usage_limits
    }))
}
