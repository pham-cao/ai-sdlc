#!/usr/bin/env python3
"""Expose Claude Code's status line usage figures to the local dashboard."""

import json
import math
import os
from pathlib import Path
import re
import shlex
import sys
import tempfile
import time


def store(path, data):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as file:
        temporary = Path(file.name)
        try:
            json.dump(data, file)
            file.write("\n")
            file.close()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def enable(project):
    project = project.resolve(strict=True)
    if not ((project / ".git").exists() or (project / "docs/project/status.yaml").is_file()):
        raise ValueError("Choose a local repository.")
    directory = project / ".claude"
    directory.mkdir(exist_ok=True)
    path = directory / "settings.local.json"
    settings = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    command = "python3 " + shlex.quote(str(Path(__file__).resolve()))
    current = settings.get("statusLine")
    if "statusLine" in settings and (
        not isinstance(current, dict) or current.get("type") != "command" or current.get("command") != command
    ):
        raise ValueError("This repository already has a status line.")
    status_line = dict(current or {"type": "command", "command": command})
    status_line.setdefault("refreshInterval", 15)
    if current == status_line:
        return
    settings["statusLine"] = status_line
    store(path, settings)


def number(value):
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0:
        return value
    return None


def claude_instance():
    pid = os.getppid()
    while pid > 1:
        try:
            stat = (Path("/proc") / str(pid) / "stat").read_text(encoding="utf-8")
            head, fields = stat.rsplit(")", 1)
            fields = fields.split()
            if head.partition("(")[2] == "claude":
                return pid, fields[19]
            pid = int(fields[1])
        except (OSError, ValueError, IndexError):
            return None
    return None


def capture(data):
    workspace = data.get("workspace") or {}
    project = workspace.get("project_dir") or data.get("cwd")
    if not isinstance(project, str) or not Path(project).is_absolute():
        return
    session = data.get("session_id")
    if not isinstance(session, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", session):
        return
    project = Path(project)
    rates = data.get("rate_limits") or {}
    context = data.get("context_window") or {}
    result = {"session_id": session, "context_percentage": number(context.get("used_percentage")), "windows": {}}
    for name in ("five_hour", "seven_day"):
        window = rates.get(name) or {}
        percentage = number(window.get("used_percentage"))
        if percentage is not None and percentage <= 100:
            result["windows"][name] = {
                "used_percentage": percentage,
                "resets_at": number(window.get("resets_at")),
            }
    if not result["windows"] and result["context_percentage"] is None:
        return
    result["updated_at"] = int(time.time())
    directory = project / ".claude/sdlc-activity.local"
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / ".gitignore").open("w", encoding="utf-8") as ignore:
        ignore.write("*\n")
    instance = claude_instance()
    if instance is not None:
        pid, started = instance
        usage = directory / "usage" / session
        usage.mkdir(parents=True, exist_ok=True)
        result["process_id"] = pid
        result["process_started"] = started
        path = usage / f"{pid}.json"
        if path.exists():
            previous = json.loads(path.read_text(encoding="utf-8"))
            if all(previous.get(key) == result[key] for key in (
                "process_started", "windows", "context_percentage",
            )):
                result["updated_at"] = previous["updated_at"]
        store(path, result)
    values = [
        f'{label}: {result["windows"][window]["used_percentage"]:g}%'
        for label, window in (("5h", "five_hour"), ("7d", "seven_day"))
        if window in result["windows"]
    ]
    if result["context_percentage"] is not None:
        values.append(f'ctx: {result["context_percentage"]:g}%')
    print(" · ".join(values))


if __name__ == "__main__":
    try:
        if len(sys.argv) == 3 and sys.argv[1] == "--enable":
            enable(Path(sys.argv[2]))
        else:
            capture(json.load(sys.stdin))
    except (OSError, ValueError, TypeError, AttributeError) as error:
        print(f"Night Shift usage: {error}", file=sys.stderr)
        sys.exit(1)
