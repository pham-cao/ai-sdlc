#!/bin/bash
# Self-check for agent-activity.sh. Run: bash plugins/sdlc/hooks/test-agent-activity.sh
set -euo pipefail
HOOK="$(cd "$(dirname "$0")" && pwd)/agent-activity.sh"
PROJECT=$(mktemp -d)
OTHER=$(mktemp -d)
cd "$OTHER"
run() { CLAUDE_PROJECT_DIR="$PROJECT" bash "$HOOK"; }
STATE="$PROJECT/.claude/sdlc-activity.local/s-1/a1.state"

echo '{"session_id":"s-1","hook_event_name":"SubagentStart","agent_id":"a1","agent_type":"sdlc:be"}' | run
[[ "$(cat "$STATE")" == $'be\trunning' ]] || { echo "FAIL: start should record running"; exit 1; }
[[ "$(cat "$PROJECT/.claude/sdlc-activity.local/.gitignore")" == "*" ]] || { echo "FAIL: activity folder should be git ignored"; exit 1; }
[[ ! -e "$OTHER/.claude" ]] || { echo "FAIL: should write to CLAUDE_PROJECT_DIR, not the current folder"; exit 1; }

echo '{"session_id": "s-1", "hook_event_name": "SubagentStop", "agent_id": "a1", "agent_type": "sdlc:be"}' | run
[[ "$(cat "$STATE")" == $'be\tfinished' ]] || { echo "FAIL: stop should record finished"; exit 1; }

echo '{"session_id":"s-1","hook_event_name":"SubagentStart","agent_id":"a2","agent_type":"sdlc:not-a-role"}' | run
echo '{"session_id":"s-1","hook_event_name":"SubagentStart","agent_id":"../a3","agent_type":"sdlc:qa"}' | run
echo '{"session_id":"../x","hook_event_name":"SubagentStart","agent_id":"a4","agent_type":"sdlc:qa"}' | run
[[ "$(ls -A "$PROJECT/.claude/sdlc-activity.local/s-1")" == "a1.state" ]] || { echo "FAIL: unknown roles and bad ids should be ignored"; exit 1; }
[[ ! -e "$PROJECT/.claude/x" ]] || { echo "FAIL: bad session id should be ignored"; exit 1; }

# Without CLAUDE_PROJECT_DIR the hook falls back to cwd from the input, with JSON escapes.
# On Windows, Claude Code sends a native path such as "D:\\work\\repo".
NATIVE=$(cygpath -w "$PROJECT" 2>/dev/null || printf '%s' "$PROJECT")
CWD_JSON=$(printf '%s' "$NATIVE" | sed 's/\\/\\\\/g')
echo "{\"session_id\":\"s-2\",\"cwd\":\"$CWD_JSON\",\"hook_event_name\":\"SubagentStart\",\"agent_id\":\"b1\",\"agent_type\":\"sdlc:qa\"}" \
  | env -u CLAUDE_PROJECT_DIR bash "$HOOK"
[[ "$(cat "$PROJECT/.claude/sdlc-activity.local/s-2/b1.state")" == $'qa\trunning' ]] || { echo "FAIL: cwd fallback"; exit 1; }

echo '{"session_id":"s-1","hook_event_name":"SessionEnd"}' | run
[[ ! -e "$PROJECT/.claude/sdlc-activity.local/s-1" ]] || { echo "FAIL: session end should clear its activity"; exit 1; }
echo '{}' | run
echo "PASS"
