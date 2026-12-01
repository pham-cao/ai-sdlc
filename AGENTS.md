# Repository Guidelines

## Project Structure

This repository hosts the `gem-ai-sdlc` Claude Code marketplace. The root `.claude-plugin/marketplace.json` lists the `sdlc` plugin and pins upstream skill dependencies by commit SHA.

- `plugins/sdlc/agents/` contains Markdown role definitions, including the QA specialists.
- `plugins/sdlc/skills/pm/` contains the PM workflow in `SKILL.md` and its state templates in `templates/`.
- `plugins/sdlc/hooks/` contains the hook registration, Bash implementations, and self-tests.
- `plugins/sdlc/.claude-plugin/plugin.json` defines plugin metadata and dependencies. `plugins/sdlc/.mcp.json` configures Context7, Playwright, and Trello.
- `docs/superpowers/specs/` contains the plugin design. The PM writes `docs/project/` state and artifacts in the project where it runs.

## Local Development and Validation

Run these commands from the repository root.

- `claude plugin validate .` validates the marketplace. `claude plugin validate plugins/sdlc` validates the plugin.
- `claude --plugin-dir ./plugins/sdlc` loads the local plugin. Install its marketplace dependencies first, then invoke `/sdlc:pm` in a scratch project to exercise the workflow.
- `bash plugins/sdlc/hooks/test-stop-guard.sh` checks the Stop hook. `bash plugins/sdlc/hooks/test-context-hooks.sh` checks session startup and compaction behavior.

## Style and Testing

Use kebab-case for agent names and filenames, and keep each agent's YAML front matter name aligned with its filename. Use two-space indentation in JSON and preserve the surrounding Bash style, including quoted expansions and `set -euo pipefail`.

Hook tests are standalone Bash scripts named `test-*.sh`. Extend the matching self-test when changing hook behavior, and use temporary project directories for fixtures. For prompt changes, exercise the affected workflow in Claude Code.

## Commits and Pull Requests

Follow the history's imperative subjects, such as “Add context checkpoints between features.” Describe the behavior change and validation in the PR, and link the issue when one exists. For releases, bump the version in `plugins/sdlc/.claude-plugin/plugin.json`.

## Agent Code Discovery

Prefer codebase-memory-mcp for symbols and call paths. Start with `search_graph`, then use `trace_path` or `get_code_snippet` for details. Use `rg` for literal text, configuration, shell scripts, or gaps in the graph.
