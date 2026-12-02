"""Record SDLC lifecycle events without collecting agent output."""

from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile


def identifier(value):
    return isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,128}", value)


def atomic_text(path, value):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as file:
        temporary = Path(file.name)
        try:
            file.write(value)
            file.close()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def project_directory(project):
    for directory in (project, *project.parents):
        if (directory / "docs/project/status.yaml").is_file() or (directory / ".git").exists():
            return directory
    return project


def enabled_for_codex(project):
    try:
        with (project / "docs/project/status.yaml").open(encoding="utf-8") as file:
            return any(re.fullmatch(r"""runtime:\s*['"]?codex['"]?\s*(?:#.*)?""", line.strip()) for line in file)
    except FileNotFoundError:
        return False


def record_usage(root, session, event):
    usage = event.get("token_usage")
    if event.get("status") != "completed" or event.get("agent_id") or not isinstance(usage, dict):
        return
    count = lambda key: max(0, int(usage.get(key) or 0))
    if "input_tokens" not in usage:
        return
    cached = min(count("input_tokens"), count("cached_input_tokens"))
    data = {"session": session, "usage": {
        "model": event.get("model") or "Codex",
        "input": count("input_tokens") - cached,
        "cache_read": cached,
        "cache_write": 0,
        "output": count("output_tokens"),
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }}
    root.mkdir(parents=True, exist_ok=True)
    (root / ".gitignore").write_text("*\n", encoding="utf-8")
    atomic_text(root / "codex-usage.json", json.dumps(data) + "\n")


def record(event, codex=False):
    session = event.get("session_id")
    project = event.get("cwd") if codex else os.environ.get("CLAUDE_PROJECT_DIR") or event.get("cwd")
    if not identifier(session) or not isinstance(project, str) or not Path(project).is_absolute():
        return
    project = project_directory(Path(project)) if codex else Path(project)
    root = project / ".claude" / "sdlc-activity.local"
    directory = root / (f"codex-{session}" if codex else session)
    kind = event.get("hook_event_name")
    if kind == "SessionEnd":
        shutil.rmtree(directory, ignore_errors=True)
        return
    if codex and not enabled_for_codex(project):
        return
    if codex and kind == "PostModelRequest":
        record_usage(root, session, event)
        return
    agent_id = event.get("agent_id")
    agent_type = event.get("agent_type")
    if not identifier(agent_id) or not isinstance(agent_type, str):
        return
    if codex:
        if not agent_type.startswith("sdlc_"):
            return
        name = agent_type[5:].replace("_", "-")
    else:
        name = agent_type[5:] if agent_type.startswith("sdlc:") else agent_type
    agents = Path(__file__).resolve().parent.parent / "agents"
    if not identifier(name) or not (agents / f"{name}.md").is_file():
        return
    state = {"SubagentStart": "running", "SubagentStop": "finished"}.get(kind)
    if state is None:
        return

    directory.mkdir(parents=True, exist_ok=True)
    (root / ".gitignore").write_text("*\n", encoding="utf-8")
    model = event.get("model", "")
    model = model if codex and isinstance(model, str) and re.fullmatch(r"[-.a-zA-Z0-9_]{1,100}", model) else ""
    fields = [name, state] + ([model] if model else [])
    atomic_text(directory / f"{agent_id}.state", "\t".join(fields) + "\n")


if __name__ == "__main__":
    try:
        event = json.load(sys.stdin)
        codex = "--codex" in sys.argv[1:]
        record(event, codex)
        if codex and event.get("hook_event_name") == "SubagentStop":
            print("{}")
    except (OSError, ValueError, TypeError, AttributeError) as error:
        print(f"SDLC activity: {error}", file=sys.stderr)
