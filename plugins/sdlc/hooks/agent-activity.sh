#!/bin/bash
# Records SDLC subagent lifecycle events for the Night Shift VS Code extension.
# Stores only identifiers and status, never agent output:
#   .claude/sdlc-activity.local/<session>/<agent id>.state  ->  "<role>\t<running|finished>"
# Reads the hook input JSON on stdin. Pure Bash, so it runs wherever the other hooks do.
set -euo pipefail

AGENTS="$(cd "$(dirname "$0")/../agents" && pwd)"
INPUT=$(cat)

# Value of a top-level string field; enough for the flat fields used here.
field() {
  printf '%s' "$INPUT" \
    | grep -o "\"$1\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" \
    | head -n1 \
    | sed -e 's/^[^:]*:[[:space:]]*"//' -e 's/"$//' -e 's/\\\\/\\/g' || true
}
identifier() { [[ "$1" =~ ^[A-Za-z0-9_-]{1,128}$ ]]; }

SESSION=$(field session_id)
KIND=$(field hook_event_name)
PROJECT="${CLAUDE_PROJECT_DIR:-$(field cwd)}"
identifier "$SESSION" && [[ -n "$PROJECT" ]] || exit 0
cd "$PROJECT" 2>/dev/null || exit 0

ROOT=".claude/sdlc-activity.local"
DIR="$ROOT/$SESSION"
if [[ "$KIND" == "SessionEnd" ]]; then
  rm -rf "$DIR"
  exit 0
fi

AGENT_ID=$(field agent_id)
TYPE=$(field agent_type)
NAME="${TYPE#sdlc:}"
identifier "$AGENT_ID" && identifier "$NAME" && [[ -f "$AGENTS/$NAME.md" ]] || exit 0
case "$KIND" in
  SubagentStart) STATE=running ;;
  SubagentStop) STATE=finished ;;
  *) exit 0 ;;
esac

mkdir -p "$DIR"
printf '*\n' > "$ROOT/.gitignore"
TEMPORARY=$(mktemp "$DIR/.state.XXXXXX")
printf '%s\t%s\n' "$NAME" "$STATE" > "$TEMPORARY"
mv -f "$TEMPORARY" "$DIR/$AGENT_ID.state"
