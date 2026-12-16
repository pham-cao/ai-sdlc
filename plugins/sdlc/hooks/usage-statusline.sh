#!/bin/bash
# Claude Code status line that exposes usage figures to the Night Shift VS Code extension.
# Pure Bash so it runs the same on Linux, macOS and Windows (Git Bash).
#
#   bash usage-statusline.sh --enable <repo>   add this status line to <repo>/.claude/settings.local.json
#   bash usage-statusline.sh                   status line mode: reads Claude Code's JSON on stdin
#
# Status line mode writes .claude/sdlc-activity.local/usage/<session>/<instance>.json with the
# 5 hour and 7 day rate limits and the context window percentage, and prints a short summary.
set -euo pipefail

SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"

# Text of the first "key": {...} object, allowing one level of nested objects.
object() {
  printf '%s' "$2" | tr -d '\r\n' \
    | grep -oE "\"$1\"[[:space:]]*:[[:space:]]*\{([^{}]|\{[^{}]*\})*\}" | head -n1 || true
}
# Fields of an object without its nested objects, so a nested key cannot match.
flat() { printf '%s' "${1#*\{}" | sed -E 's/\{[^{}]*\}//g'; }
string() {
  printf '%s' "$2" | tr -d '\r\n' \
    | grep -o "\"$1\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" | head -n1 \
    | sed -e 's/^[^:]*:[[:space:]]*"//' -e 's/"$//' -e 's/\\\\/\\/g' || true
}
number() {
  local value
  value=$(printf '%s' "$2" | grep -oE "\"$1\"[[:space:]]*:[[:space:]]*[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?" \
    | head -n1 | sed -E 's/^[^:]*:[[:space:]]*//' || true)
  printf '%s' "$value"
}
percentage() { [[ -n "$1" ]] && awk -v n="$1" 'BEGIN { exit !(n >= 0 && n <= 100) }'; }
identifier() { [[ "$1" =~ ^[A-Za-z0-9_-]{1,128}$ ]]; }
quote() { printf '"%s"' "$(printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')"; }

enable() {
  local project="$1"
  cd "$project" 2>/dev/null || { echo "Night Shift usage: cannot open $project" >&2; exit 1; }
  if [[ ! -e .git && ! -f docs/project/status.yaml ]]; then
    echo "Night Shift usage: choose a local repository." >&2
    exit 1
  fi
  mkdir -p .claude
  local settings=".claude/settings.local.json"
  local command
  command="bash $(quote "$SELF")"
  local entry
  entry="\"statusLine\": {\"type\": \"command\", \"command\": $(quote "$command"), \"refreshInterval\": 15}"
  if [[ ! -s "$settings" ]] || ! grep -q '[^[:space:]{}]' "$settings"; then
    printf '{\n  %s\n}\n' "$entry" > "$settings"
    return
  fi
  if grep -q '"statusLine"' "$settings"; then
    # Already ours: nothing to do. Someone else's: keep it.
    grep -qF "usage-statusline.sh" "$settings" && return
    echo "Night Shift usage: this repository already has a status line." >&2
    exit 1
  fi
  local temporary
  temporary=$(mktemp "$settings.XXXXXX")
  # Insert the key right after the opening brace of the top-level object.
  # The entry goes through the environment: awk -v would undo its JSON escapes.
  ENTRY="$entry" awk '
    !done && (i = index($0, "{")) { $0 = substr($0, 1, i) "\n  " ENVIRON["ENTRY"] "," substr($0, i + 1); done = 1 }
    { print }
  ' "$settings" > "$temporary"
  mv -f "$temporary" "$settings"
}

capture() {
  local input project session
  input=$(cat)
  project=$(string project_dir "$(object workspace "$input")")
  [[ -n "$project" ]] || project=$(string cwd "$input")
  session=$(string session_id "$input")
  [[ -n "$project" ]] && identifier "$session" || return 0
  cd "$project" 2>/dev/null || return 0

  local rates context windows="" summary="" name label window used resets
  rates=$(object rate_limits "$input")
  context=$(number used_percentage "$(flat "$(object context_window "$input")")")
  percentage "$context" || context=""
  for name in five_hour seven_day; do
    window=$(flat "$(object "$name" "$rates")")
    used=$(number used_percentage "$window")
    resets=$(number resets_at "$window")
    percentage "$used" || continue
    [[ -n "$windows" ]] && windows+=", "
    windows+="\"$name\": {\"used_percentage\": $used, \"resets_at\": ${resets:-null}}"
    [[ "$name" == five_hour ]] && label=5h || label=7d
    summary+="${summary:+ · }$label: $used%"
  done
  [[ -n "$context" ]] && summary+="${summary:+ · }ctx: $context%"
  [[ -n "$windows" || -n "$context" ]] || return 0

  local root=".claude/sdlc-activity.local"
  local directory="$root/usage/$session"
  mkdir -p "$directory"
  printf '*\n' > "$root/.gitignore"
  # One file per Claude process; $PPID is the process that runs this status line.
  local temporary
  temporary=$(mktemp "$directory/.usage.XXXXXX")
  printf '{"session_id": "%s", "context_percentage": %s, "windows": {%s}, "updated_at": %s}\n' \
    "$session" "${context:-null}" "$windows" "$(date +%s)" > "$temporary"
  mv -f "$temporary" "$directory/$PPID.json"
  printf '%s\n' "$summary"
}

if [[ "${1:-}" == "--enable" && $# -eq 2 ]]; then
  enable "$2"
else
  capture
fi
