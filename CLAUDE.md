# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository. See also `AGENTS.md` (structure, style, commit conventions) and `README.md` (architecture diagram, Night Shift usage).

## What this repo is

A Claude Code plugin marketplace (`.claude-plugin/marketplace.json`) containing one plugin, `plugins/sdlc`. Most of the "code" is prompt files (Markdown agents and a skill), plus a few Bash/Python hooks and a VS Code extension. Upstream skill plugins are pinned by commit SHA in the marketplace file and listed as `dependencies` in `plugins/sdlc/.claude-plugin/plugin.json`.

## Commands

Run from the repo root.

```bash
claude plugin validate .                 # validate marketplace
claude plugin validate plugins/sdlc      # validate plugin
claude --plugin-dir ./plugins/sdlc       # load local plugin; run /sdlc:pm in a scratch project

bash plugins/sdlc/hooks/test-stop-guard.sh      # Stop hook tests
bash plugins/sdlc/hooks/test-context-hooks.sh   # SessionStart/PreCompact tests
bash plugins/sdlc/hooks/test-agent-activity.sh  # SubagentStart/Stop activity tests
bash plugins/sdlc/hooks/test-usage-statusline.sh # status line usage capture and --enable

# VS Code extension (Node 20+), from plugins/sdlc/vscode-extension
npm install
npm run build                                  # bundle to dist/ and copy ../agents into agents/
npm run typecheck
npm test                                       # node --test, TypeScript runs directly
node --test --test-name-pattern="<name>" test/ # single test
```

Hook tests are standalone scripts with temporary project dirs; extend the matching `test-*.sh` when changing a hook. Prompt changes can only be verified by exercising the workflow in Claude Code. Releases bump `version` in `plugins/sdlc/.claude-plugin/plugin.json`.

## Architecture

**State lives in files, not conversation.** The PM skill (`plugins/sdlc/skills/pm/SKILL.md`) is an orchestrator loop: it reads/writes `docs/project/status.yaml` (in the *target* project, seeded from `skills/pm/templates/`), dispatches role subagents (`plugins/sdlc/agents/*.md`) with explicit file paths to read and write, and asks the user for every decision and approval. Subagents have fresh context and never talk to each other, only through files under `docs/project/specs/<slug>/` and `docs/project/bugs/`. The PM is told to keep its own context small and never read specs/code itself.

Feature lifecycle in `status.yaml`: requirements (ba) → ux (ux, only if `has_ui`) → design (architect, produces tasks) → test-design (qa) → build (be/fe, then qa execute + reviewer, 3 failed attempts = blocked) → test-report → release (PR). Changing a phase name, status field or agent return shape in SKILL.md usually requires matching changes in the agents, the hooks, and the VS Code extension, whose `src/status.ts` parses `status.yaml`.

**Hooks (`plugins/sdlc/hooks/hooks.json`) tie the loop together:**
- `stop-guard.sh` blocks Stop while `status.yaml` has `state: running` (only if the file changed since the last block, to avoid infinite loops; marker `.claude/sdlc-stop.local`).
- `context-hooks.sh session-start|pre-compact` re-injects "reload the pm skill and re-read status.yaml" after auto-compaction and keeps compaction summaries minimal.
- `agent-activity.sh` records `SubagentStart/Stop/SessionEnd` for `sdlc:*` agents into `.claude/sdlc-activity.local/` (identifiers and status only), consumed by the VS Code extension. Hooks are pure Bash on purpose: on Windows `python3` is often the Microsoft Store stub, so a Python hook silently does nothing.
- `usage-statusline.sh` is not registered as a hook: it is a Claude Code status line (`--enable <repo>` adds it to that repo's `settings.local.json`). It writes rate-limit and context percentages to `.claude/sdlc-activity.local/usage/<session>/<pid>.json`; the extension treats files older than 180 s as stale.

Hook scripts must run on Linux and on Windows Git Bash: Bash plus `grep -E`, `sed -E`, `awk` only (no `jq`, Python or `/proc`), and JSON parsed with grep/sed. `.gitattributes` keeps `*.sh` LF. `.github/workflows/hooks.yml` runs every `test-*.sh` and the extension tests on ubuntu-latest and windows-latest.

**`plugins/sdlc/vscode-extension/`** is the Night Shift VS Code extension (TypeScript, esbuild, no runtime deps). It never drives the PM; it only reads `docs/project/status.yaml`, `decisions.md`, `.claude/sdlc-activity.local/` and Claude Code transcripts under `~/.claude/projects/`. Split by whether `vscode` is imported:
- Pure modules, unit-tested with `node --test` (`status.ts` parser for the status template, `activity.ts`, `usage.ts`, `agents.ts`, `snapshot.ts`). They are imported with `.ts` extensions and must stay free of enums and parameter properties so Node can strip types.
- VS Code glue (`extension.ts`, `store.ts` file watching plus a 2 s poll for transcripts, `panel.ts` webview, `tree.ts` sidebar).
- The dashboard UI in `media/` is a template (`template.html`, `sc-for`/`sc-if` tags) rendered by `runtime.js` from `dashboard.js`, which maps a snapshot to display values. The snapshot shape is defined in `src/snapshot.ts`; change both sides together. `esbuild.mjs` copies `../agents` into the package, so agent roles are listed from there.

**`plugins/sdlc/.mcp.json`** configures Context7, Playwright and Trello MCP servers used by agents; Trello sync is optional and chosen by the user during discovery.

`docs/superpowers/specs/` holds the plugin design document.
