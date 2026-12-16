#!/bin/bash
# Self-check for usage-statusline.sh. Run: bash plugins/sdlc/hooks/test-usage-statusline.sh
set -euo pipefail
SCRIPT="$(cd "$(dirname "$0")" && pwd)/usage-statusline.sh"
PROJECT=$(mktemp -d)
cd "$(mktemp -d)"
fail() { echo "FAIL: $1"; exit 1; }

# On Windows, Claude Code sends native paths such as "D:\\work\\repo".
NATIVE=$(cygpath -w "$PROJECT" 2>/dev/null || printf '%s' "$PROJECT")
DIR_JSON=$(printf '%s' "$NATIVE" | sed 's/\\/\\\\/g')

# Shape of Claude Code's status line input, with nested objects that must not confuse the parser.
INPUT=$(cat <<JSON
{
  "session_id": "sess-1",
  "cwd": "$DIR_JSON",
  "workspace": {"current_dir": "$DIR_JSON", "project_dir": "$DIR_JSON"},
  "model": {"id": "claude-x", "display_name": "X"},
  "context_window": {
    "total_input_tokens": 1000,
    "current_usage": {"input_tokens": 5, "used_percentage": 99},
    "used_percentage": 42.5,
    "remaining_percentage": 57.5
  },
  "rate_limits": {
    "five_hour": {"used_percentage": 12, "resets_at": 1900000000},
    "seven_day": {"used_percentage": 150, "resets_at": 1900000001}
  }
}
JSON
)

OUTPUT=$(printf '%s' "$INPUT" | bash "$SCRIPT")
[[ "$OUTPUT" == "5h: 12% · ctx: 42.5%" ]] || fail "summary was '$OUTPUT'"
FILES=("$PROJECT"/.claude/sdlc-activity.local/usage/sess-1/*.json)
[[ ${#FILES[@]} -eq 1 && -f "${FILES[0]}" ]] || fail "expected one usage file"
DATA=$(cat "${FILES[0]}")
[[ "$DATA" == *'"session_id": "sess-1"'* ]] || fail "session id missing: $DATA"
[[ "$DATA" == *'"context_percentage": 42.5'* ]] || fail "context should come from context_window, not current_usage: $DATA"
[[ "$DATA" == *'"five_hour": {"used_percentage": 12, "resets_at": 1900000000}'* ]] || fail "five hour window: $DATA"
[[ "$DATA" != *seven_day* ]] || fail "a percentage over 100 should be dropped: $DATA"
[[ "$DATA" =~ \"updated_at\":\ [0-9]+ ]] || fail "updated_at missing: $DATA"
[[ "$(cat "$PROJECT/.claude/sdlc-activity.local/.gitignore")" == "*" ]] || fail "activity folder should be git ignored"
# The file must be valid JSON for the extension.
if command -v node >/dev/null; then node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' "${FILES[0]}" || fail "invalid JSON"; fi

# No figures, bad session id, or no project: nothing written, nothing printed.
EMPTY=$(mktemp -d)
EMPTY_JSON=$(printf '%s' "$(cygpath -w "$EMPTY" 2>/dev/null || printf '%s' "$EMPTY")" | sed 's/\\/\\\\/g')
[[ -z "$(printf '{"session_id":"s","cwd":"%s"}' "$EMPTY_JSON" | bash "$SCRIPT")" ]] || fail "no figures should print nothing"
printf '{"session_id":"../x","cwd":"%s","context_window":{"used_percentage":3}}' "$EMPTY_JSON" | bash "$SCRIPT" >/dev/null
printf '{"session_id":"s"}' | bash "$SCRIPT" >/dev/null
[[ ! -e "$EMPTY/.claude" ]] || fail "invalid input should write nothing"

# --enable: new file, idempotent, merges into other settings, refuses a foreign status line.
REPO=$(mktemp -d)
mkdir "$REPO/.git"
bash "$SCRIPT" --enable "$REPO"
SETTINGS="$REPO/.claude/settings.local.json"
grep -q '"refreshInterval": 15' "$SETTINGS" || fail "enable should write the status line"
grep -q 'usage-statusline.sh' "$SETTINGS" || fail "enable should point at the script"
BEFORE=$(cat "$SETTINGS")
bash "$SCRIPT" --enable "$REPO"
[[ "$(cat "$SETTINGS")" == "$BEFORE" ]] || fail "enable twice should change nothing"
printf '{\n  "permissions": {"allow": ["Bash(ls)"]}\n}\n' > "$SETTINGS"
bash "$SCRIPT" --enable "$REPO"
grep -q '"permissions"' "$SETTINGS" && grep -q '"statusLine"' "$SETTINGS" || fail "enable should keep other settings"
if command -v node >/dev/null; then node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' "$SETTINGS" || fail "merged settings are invalid JSON"; fi
printf '{"statusLine": {"type": "command", "command": "other"}}\n' > "$SETTINGS"
if bash "$SCRIPT" --enable "$REPO" 2>/dev/null; then fail "a foreign status line should be kept"; fi
grep -q '"other"' "$SETTINGS" || fail "foreign status line was changed"
if bash "$SCRIPT" --enable "$(mktemp -d)" 2>/dev/null; then fail "enable outside a repo should fail"; fi
echo "PASS"
