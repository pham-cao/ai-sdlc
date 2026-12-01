use std::fs;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, UNIX_EPOCH};

use serde_json::{json, Value};

use crate::{activity::Activity, load_agents, monitor::Monitor, terminal::Terminals};

pub(crate) fn serve(agents: &Path) -> io::Result<()> {
    let project = std::env::current_dir()?;
    let listener = TcpListener::bind(("127.0.0.1", 8765))?;
    println!("Night Shift → http://{}", listener.local_addr()?);
    let host = listener.local_addr()?.to_string();
    listener.set_nonblocking(true)?;
    let mut terminals = Terminals::default();
    loop {
        terminals.expire();
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = handle(&mut stream, &host, &project, agents, &mut terminals);
            }
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => thread::sleep(Duration::from_millis(20)),
            Err(error) => return Err(error),
        }
    }
}

fn handle(stream: &mut TcpStream, host: &str, project: &Path, agents: &Path, terminals: &mut Terminals) -> io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(1)))?;
    stream.set_write_timeout(Some(Duration::from_secs(1)))?;
    let mut reader = BufReader::new(&mut *stream);
    let mut request = String::new();
    reader.read_line(&mut request)?;
    let mut valid_host = false;
    let mut same_origin = false;
    let mut length = 0;
    let origin = format!("http://{host}");
    for _ in 0..64 {
        let mut header = String::new();
        if reader.read_line(&mut header)? == 0 || header.trim().is_empty() {
            break;
        }
        if let Some((name, value)) = header.split_once(':') {
            if name.eq_ignore_ascii_case("host") {
                valid_host = value.trim() == host;
            } else if name.eq_ignore_ascii_case("origin") {
                same_origin = value.trim() == origin;
            } else if name.eq_ignore_ascii_case("content-length") {
                length = value.trim().parse().unwrap_or(usize::MAX);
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
    if let Some(action) = route.strip_prefix("/api/terminal/") {
        if method != Some("POST") || !same_origin {
            return respond(stream, "403 Forbidden", "text/plain", "Same-origin POST required.");
        }
        if length > 64 * 1024 {
            return respond(stream, "413 Content Too Large", "text/plain", "Input too large.");
        }
        let mut body = vec![0; length];
        reader.read_exact(&mut body)?;
        return terminal_request(stream, terminals, action, selected.as_deref(), query, &body);
    }
    if method != Some("GET") {
        return respond(stream, "405 Method Not Allowed", "text/plain", "Unsupported method.");
    }
    match route {
        "/" => respond(stream, "200 OK", "text/html; charset=utf-8", include_str!("../web/index.html")),
        "/dashboard.js" => respond(stream, "200 OK", "text/javascript; charset=utf-8", include_str!("../web/dashboard.js")),
        "/terminal.js" => respond(stream, "200 OK", "text/javascript; charset=utf-8", include_str!("../web/terminal.js")),
        "/xterm.js" => respond(stream, "200 OK", "text/javascript; charset=utf-8", include_str!("../web/vendor/xterm.js")),
        "/xterm.css" => respond(stream, "200 OK", "text/css; charset=utf-8", include_str!("../web/vendor/xterm.css")),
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

fn terminal_request(
    stream: &mut TcpStream, terminals: &mut Terminals, action: &str,
    path: Option<&Path>, query: &str, body: &[u8],
) -> io::Result<()> {
    if action == "start" {
        let result = (|| {
            let directory = path.ok_or_else(|| io::Error::other("Hãy chọn repo trước."))?.canonicalize()?;
            if !directory.is_dir() || !is_repo(&directory) {
                return Err(io::Error::other("Hãy chọn một repo local."));
            }
            let id = terminals.start(&directory, parse_size(body)?)?;
            Ok(json!({ "id": id }))
        })();
        return send_json(stream, result);
    }
    let Some(id) = query.strip_prefix("id=").filter(|id| {
        id.len() == 48 && id.bytes().all(|byte| byte.is_ascii_hexdigit())
    }) else {
        return respond(stream, "400 Bad Request", "text/plain", "Invalid terminal session.");
    };
    match action {
        "input" => send_json(stream, terminals.input(id, body).map(|_| json!({}))),
        "resize" => send_json(stream, parse_size(body).and_then(|size| terminals.resize(id, size)).map(|_| json!({}))),
        "output" => match terminals.output(id) {
            Ok((bytes, closed)) => {
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: {}\r\nX-Terminal-Exited: {closed}\r\nCache-Control: no-store\r\nCross-Origin-Resource-Policy: same-origin\r\nConnection: close\r\n\r\n", bytes.len())?;
                stream.write_all(&bytes)
            }
            Err(error) => send_json(stream, Err(error)),
        },
        "close" => {
            terminals.close(id);
            send_json(stream, Ok(json!({})))
        }
        _ => respond(stream, "404 Not Found", "text/plain", "Not found."),
    }
}

fn parse_size(body: &[u8]) -> io::Result<(u16, u16)> {
    let (columns, rows): (u16, u16) = serde_json::from_slice(body)?;
    Ok((columns.clamp(2, 512), rows.clamp(2, 256)))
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
    let activity = Activity::read(&directory);
    let context = crate::context::read(&directory, &activity);
    let usage_limits = context.limits(&directory);
    let agents = load_agents(agents)?.iter().map(|agent| json!({
        "name": agent.name, "model": agent.field("model"),
        "description": agent.field("description"),
        "activity": activity.label(&agent.name)
    })).collect::<Vec<_>>();
    let decisions = fs::read_to_string(directory.join("docs/project/decisions.md")).unwrap_or_default();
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
        "decisions": decisions,
        "context": context,
        "usage_limits": usage_limits
    }))
}
