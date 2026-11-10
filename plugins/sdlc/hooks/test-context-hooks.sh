#!/bin/bash
# Self-check for context-hooks.sh. Run: bash plugins/sdlc/hooks/test-context-hooks.sh
set -euo pipefail
HOOK="$(cd "$(dirname "$0")" && pwd)/context-hooks.sh"
cd "$(mktemp -d)"
ss() { printf '{"session_id":"x","source":"%s"}' "$1" | bash "$HOOK" session-start; }
fail() { echo "FAIL: $1"; exit 1; }

[[ -z "$(ss clear)" ]] || fail "no status file should print nothing"
mkdir -p docs/project
echo "state: checkpoint" > docs/project/status.yaml
ss clear | grep -q '"initialUserMessage"' || fail "clear at checkpoint should auto-resume"
ss clear | python3 -c 'import json,sys; json.load(sys.stdin)' || fail "clear output must be valid JSON"
ss startup | grep -q 'in progress' || fail "startup at checkpoint should only hint"
ss startup | grep -q initialUserMessage && fail "startup must not auto-resume"
echo "state: running" > docs/project/status.yaml
ss compact | grep -q 'invoke the sdlc:pm skill again' || fail "compact while running should reload PM"
ss clear | grep -q initialUserMessage && fail "clear while running must not auto-resume"
echo "state: done" > docs/project/status.yaml
[[ -z "$(ss startup)" ]] || fail "done project should print nothing"
echo '{}' | bash "$HOOK" pre-compact | grep -q 'docs/project' || fail "pre-compact should print instructions"
echo "PASS"
