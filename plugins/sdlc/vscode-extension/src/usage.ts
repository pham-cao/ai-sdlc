import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Activity } from "./activity.ts";

const TAIL_BYTES = 512 * 1024;
const RECENT_MS = 15 * 60 * 1000;
const STALE_SECONDS = 180;

export interface Usage {
  model: string;
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  timestamp: string;
}

export interface Context {
  session: string;
  usage: Usage | null;
}

export interface LimitWindow {
  used_percentage?: number | null;
  resets_at?: number | null;
}

export interface Limits {
  session_id: string;
  context_percentage?: number | null;
  windows: Record<string, LimitWindow>;
  updated_at?: number;
}

const none = (): Context => ({ session: "", usage: null });

export function configDirectory(): string {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
}

// Claude Code names a project's transcript folder after its path, with every
// non-alphanumeric character replaced by "-".
export function directoryKey(project: string): string {
  return project.replace(/[^A-Za-z0-9]/g, "-");
}

export function readContext(project: string, activity: Activity, config = configDirectory()): Context {
  const directory = path.join(config, "projects", directoryKey(project));
  let names: string[];
  try { names = fs.readdirSync(directory); } catch { return none(); }
  const now = Date.now();
  const sessions = names.flatMap(name => {
    if (!name.endsWith(".jsonl")) return [];
    const file = path.join(directory, name);
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile()) return [];
      const id = name.slice(0, -".jsonl".length);
      const active = now - stat.mtimeMs < RECENT_MS && activity.sessionActive(id);
      return [{ active, time: stat.mtimeMs, file, id }];
    } catch {
      return [];
    }
  });
  sessions.sort((a, b) => Number(b.active) - Number(a.active) || b.time - a.time);
  for (const { file, id } of sessions.slice(0, 8)) {
    const source = tail(file);
    const context = source === null ? null : parseTranscript(source, project, id);
    if (context) return context;
  }
  return none();
}

function tail(file: string): string | null {
  let handle: number | undefined;
  try {
    handle = fs.openSync(file, "r");
    const length = fs.fstatSync(handle).size;
    const start = Math.max(0, length - TAIL_BYTES);
    const buffer = Buffer.alloc(length - start);
    fs.readSync(handle, buffer, 0, buffer.length, start);
    let text = buffer.toString("utf8");
    if (start > 0) {
      // The first line is probably cut in half.
      const newline = text.indexOf("\n");
      if (newline < 0) return null;
      text = text.slice(newline + 1);
    }
    return text;
  } catch {
    return null;
  } finally {
    if (handle !== undefined) fs.closeSync(handle);
  }
}

function inside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

// Reads token counts only; message content is never copied out of the transcript.
export function parseTranscript(source: string, project: string, session: string): Context | null {
  const context: Context = { session, usage: null };
  let belongsToProject = false;
  let afterCompaction = true;
  const lines = source.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    let entry: any;
    try { entry = JSON.parse(lines[i]); } catch { continue; }
    if (entry?.subtype === "compact_boundary") afterCompaction = false;
    const cwd = entry?.cwd;
    if (typeof cwd !== "string" || !inside(cwd, project)) continue;
    belongsToProject = true;
    if (entry.isSidechain === true || entry.isMeta === true || !afterCompaction) continue;
    if (entry.type !== "assistant") continue;
    const message = entry.message ?? {};
    const counts = message.usage ?? {};
    const model = message.model;
    if (typeof model === "string" && !model.startsWith("<") && Number.isInteger(counts.input_tokens)) {
      context.usage = {
        model,
        input: counts.input_tokens,
        output: counts.output_tokens ?? 0,
        cache_read: counts.cache_read_input_tokens ?? 0,
        cache_write: counts.cache_creation_input_tokens ?? 0,
        timestamp: typeof entry.timestamp === "string" ? entry.timestamp : "",
      };
      break;
    }
  }
  return belongsToProject ? context : null;
}

// Rate-limit figures come from hooks/usage-statusline.sh, which writes one file
// per Claude process. Claude Code refreshes the status line every 15 s, so a
// snapshot older than STALE_SECONDS belongs to a process that has exited.
// Among the live ones, prefer the snapshot that has seen the most usage.
export function readLimits(project: string, session: string, nowSeconds = Date.now() / 1000): Limits | null {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(session)) return null;
  const directory = path.join(project, ".claude", "sdlc-activity.local", "usage", session);
  let names: string[];
  try { names = fs.readdirSync(directory); } catch { return null; }
  const candidates: Limits[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(directory, name), "utf8")) as Limits;
      if (data.session_id !== session || !(nowSeconds - (data.updated_at ?? 0) <= STALE_SECONDS)) continue;
      data.windows ??= {};
      for (const [key, window] of Object.entries(data.windows)) {
        if (typeof window.resets_at === "number" && window.resets_at <= nowSeconds) delete data.windows[key];
      }
      candidates.push(data);
    } catch {
      // Skip unreadable snapshots.
    }
  }
  if (candidates.length === 0) return null;
  const reference = candidates.reduce((a, b) => ((b.updated_at ?? 0) > (a.updated_at ?? 0) ? b : a));
  const names2 = ["five_hour", "seven_day"];
  const resets = names2.map(name => reference.windows[name]?.resets_at ?? null);
  const percent = (data: Limits, name: string, reset: number) => {
    const window = data.windows[name];
    return window?.resets_at === reset ? window.used_percentage ?? -1 : -1;
  };
  candidates.sort((a, b) => {
    for (const [index, name] of names2.entries()) {
      const reset = resets[index];
      if (reset === null) continue;
      const order = percent(a, name, reset) - percent(b, name, reset);
      if (order !== 0) return order;
    }
    return (a.updated_at ?? 0) - (b.updated_at ?? 0);
  });
  return candidates.at(-1) ?? null;
}
