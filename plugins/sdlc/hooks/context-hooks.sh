#!/bin/bash
# Context management for the SDLC PM. Usage: context-hooks.sh session-start | pre-compact
# Reads the hook input JSON on stdin. Does nothing unless docs/project/status.yaml exists.
set -euo pipefail

STATUS="docs/project/status.yaml"
INPUT=$(cat)
[[ -f "$STATUS" ]] || exit 0
STATE=$(grep -m1 '^state:' "$STATUS" | awk '{print $2}' || true)
SOURCE=$(printf '%s' "$INPUT" | grep -o '"source"[[:space:]]*:[[:space:]]*"[a-z]*"' | grep -o '"[a-z]*"$' | tr -d '"' || true)

RESUME='Continue the SDLC project: invoke the sdlc:pm skill and resume from docs/project/status.yaml (read its handoff field first).'

case "${1:-}" in
  session-start)
    if [[ "$SOURCE" == "clear" && "$STATE" == "checkpoint" ]]; then
      printf '{"hookSpecificOutput":{"hookEventName":"SessionStart","initialUserMessage":"%s"}}\n' "$RESUME"
    elif [[ "$SOURCE" == "compact" && "$STATE" == "running" ]]; then
      echo "The conversation was just compacted while the SDLC PM was running. Before doing anything else, invoke the sdlc:pm skill again to reload its instructions, re-read docs/project/status.yaml, and continue from the recorded phase. Do not rely on the compacted summary for state."
    elif [[ "$STATE" == "checkpoint" || "$STATE" == "running" || "$STATE" == "waiting_user" ]]; then
      echo "An SDLC project is in progress in docs/project/ (state: $STATE). If the user asks to continue, invoke the sdlc:pm skill."
    fi
    ;;
  pre-compact)
    cat <<'TXT'
This session is running the SDLC PM. All project state is in files under docs/project/, so the summary must stay short. Keep only: the current feature slug and phase, the question or approval the user is being asked for right now, and any user instruction not yet written to docs/project/decisions.md. Drop subagent outputs, file contents, diffs and test logs; they are already saved in files.
TXT
    ;;
esac
exit 0
