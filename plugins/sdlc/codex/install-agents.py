#!/usr/bin/env python3
"""Install SDLC's project-scoped Codex subagent profiles."""

import argparse
from pathlib import Path
import sys


def install(project):
    if not project.is_dir():
        raise ValueError(f"Project directory not found: {project}")
    target = project / ".codex" / "agents"
    source = Path(__file__).resolve().parent / "profiles"
    target.mkdir(parents=True, exist_ok=True)
    conflicts = []
    for profile in sorted(source.glob("*.toml")):
        destination = target / profile.name
        content = profile.read_bytes()
        try:
            with destination.open("xb") as file:
                file.write(content)
        except FileExistsError:
            if destination.read_bytes() != content:
                conflicts.append(destination)
    if conflicts:
        raise ValueError("Existing profiles were preserved: " + ", ".join(map(str, conflicts)))
    print(f"SDLC Codex profiles available in {target}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", nargs="?", type=Path, default=Path.cwd())
    try:
        install(parser.parse_args().project.resolve())
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
