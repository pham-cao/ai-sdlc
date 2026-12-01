"""Record SDLC lifecycle events without collecting agent output."""

import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile


def identifier(value):
    return isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,128}", value)


def record(event):
    session = event.get("session_id")
    project = os.environ.get("CLAUDE_PROJECT_DIR") or event.get("cwd")
    if not identifier(session) or not isinstance(project, str) or not Path(project).is_absolute():
        return
    root = Path(project) / ".claude" / "sdlc-activity.local"
    directory = root / session
    kind = event.get("hook_event_name")
    if kind == "SessionEnd":
        shutil.rmtree(directory, ignore_errors=True)
        return
    agent_id = event.get("agent_id")
    agent_type = event.get("agent_type")
    if not identifier(agent_id) or not isinstance(agent_type, str):
        return
    name = agent_type[5:] if agent_type.startswith("sdlc:") else agent_type
    agents = Path(__file__).resolve().parent.parent / "agents"
    if not identifier(name) or not (agents / f"{name}.md").is_file():
        return
    state = {"SubagentStart": "running", "SubagentStop": "finished"}.get(kind)
    if state is None:
        return

    directory.mkdir(parents=True, exist_ok=True)
    (root / ".gitignore").write_text("*\n", encoding="utf-8")
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=directory, delete=False) as file:
        temporary = Path(file.name)
        try:
            file.write(f"{name}\t{state}\n")
            file.close()
            temporary.replace(directory / f"{agent_id}.state")
        finally:
            temporary.unlink(missing_ok=True)


if __name__ == "__main__":
    try:
        record(json.load(sys.stdin))
    except (OSError, ValueError, AttributeError) as error:
        print(f"SDLC activity: {error}", file=sys.stderr)
