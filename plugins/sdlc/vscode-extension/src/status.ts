// Reads the block structure written by the PM status template
// (skills/pm/templates/status.yaml). Not a general YAML parser.

export interface Task {
  id: string;
  title: string;
  owner: string;
  state: string;
  dependencies: string[];
  attempts: number;
  bugs: string[];
}

export interface Feature {
  slug: string;
  phase: string;
  has_ui: boolean | null;
  pr: string;
  tasks: Task[];
}

export interface Project {
  current: string;
  project: string;
  phase: string;
  state: string;
  waiting: string;
  features: Feature[];
}

export function emptyProject(): Project {
  return { current: "", project: "", phase: "", state: "", waiting: "", features: [] };
}

export function scalar(raw: string): string {
  const value = raw.trim();
  const quote = value[0];
  if (quote === "'" || quote === '"') {
    const end = value.lastIndexOf(quote);
    if (end > 0) return value.slice(1, end);
  }
  const comment = value.indexOf(" #");
  return (comment >= 0 ? value.slice(0, comment) : value).trim();
}

function inlineList(value: string): string[] | null {
  if (!value.startsWith("[") || !value.endsWith("]")) return null;
  return value.slice(1, -1).split(",").map(scalar).filter(id => id !== "");
}

// Splits on commas that are outside quotes, [lists] and {maps}.
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (quote) {
      if (character === quote) quote = "";
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === "[" || character === "{") {
      depth++;
    } else if (character === "]" || character === "}") {
      depth--;
    } else if (character === "," && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

// Reads a one-line flow mapping such as `{slug: x, phase: done, pr: "url"}`,
// which the PM writes when it archives a finished feature.
export function flowMapping(content: string): Map<string, string> | null {
  const trimmed = content.trim();
  const end = trimmed.lastIndexOf("}");
  if (!trimmed.startsWith("{") || end < 0) return null;
  const text = trimmed.slice(0, end + 1);
  const fields = new Map<string, string>();
  for (const part of splitTopLevel(text.slice(1, -1))) {
    const pair = split(part.trim());
    if (pair) fields.set(pair[0].trim(), pair[1].trim());
  }
  return fields;
}

function featureFrom(fields: Map<string, string>): Feature {
  const hasUi = scalar(fields.get("has_ui") ?? "");
  return {
    slug: scalar(fields.get("slug") ?? ""),
    phase: scalar(fields.get("phase") ?? ""),
    has_ui: hasUi === "true" ? true : hasUi === "false" ? false : null,
    pr: scalar(fields.get("pr") ?? ""),
    tasks: [],
  };
}

function taskFrom(fields: Map<string, string>): Task {
  const attempts = scalar(fields.get("attempts") ?? "");
  return {
    id: scalar(fields.get("id") ?? ""),
    title: scalar(fields.get("title") ?? ""),
    owner: scalar(fields.get("owner") ?? ""),
    state: scalar(fields.get("state") ?? ""),
    dependencies: inlineList(scalar(fields.get("depends_on") ?? "")) ?? [],
    attempts: /^\d+$/.test(attempts) ? Number(attempts) : 0,
    bugs: inlineList(scalar(fields.get("bugs") ?? "")) ?? [],
  };
}

function split(content: string): [string, string] | null {
  const at = content.indexOf(":");
  return at < 0 ? null : [content.slice(0, at), content.slice(at + 1)];
}

export function parseStatus(source: string): Project {
  const project = emptyProject();
  let inFeatures = false;
  let tasksIndent: number | null = null;
  let dependencyIndent: number | null = null;
  let taskFields = 0;

  for (const line of source.split(/\r?\n/)) {
    const content = line.trimStart();
    if (content === "" || content.startsWith("#")) continue;
    const indent = line.length - content.length;

    if (indent === 0 && !content.startsWith("-")) {
      inFeatures = content.startsWith("features:");
      tasksIndent = null;
      dependencyIndent = null;
      const pair = split(content);
      if (pair) {
        const [key, value] = pair;
        if (key === "current_feature") project.current = scalar(value);
        else if (key === "project") project.project = scalar(value);
        else if (key === "phase") project.phase = scalar(value);
        else if (key === "state") project.state = scalar(value);
        else if (key === "waiting_for") project.waiting = scalar(value);
      }
    }
    if (!inFeatures) continue;

    const flow = content.startsWith("- {") ? flowMapping(content.slice(2)) : null;
    if (flow?.has("slug")) {
      project.features.push(featureFrom(flow));
      tasksIndent = null;
      dependencyIndent = null;
      continue;
    }
    if (content.startsWith("- slug:")) {
      project.features.push({
        slug: scalar(content.slice("- slug:".length)),
        phase: "", has_ui: null, pr: "", tasks: [],
      });
      tasksIndent = null;
      dependencyIndent = null;
      continue;
    }
    const feature = project.features.at(-1);
    if (!feature) continue;

    if (content.startsWith("tasks:")) {
      tasksIndent = indent;
      dependencyIndent = null;
      continue;
    }
    if (tasksIndent === null) {
      const pair = split(content);
      if (pair) {
        const [key, raw] = pair;
        const value = scalar(raw);
        if (key === "phase") feature.phase = value;
        else if (key === "has_ui") feature.has_ui = value === "true" ? true : value === "false" ? false : null;
        else if (key === "pr") feature.pr = value;
      }
      continue;
    }
    if (indent < tasksIndent || (indent === tasksIndent && !content.startsWith("-"))) {
      tasksIndent = null;
      continue;
    }
    if (flow?.has("id")) {
      feature.tasks.push(taskFrom(flow));
      dependencyIndent = null;
      continue;
    }
    if (content.startsWith("- id:")) {
      feature.tasks.push({
        id: scalar(content.slice("- id:".length)),
        title: "", owner: "", state: "", dependencies: [], attempts: 0, bugs: [],
      });
      taskFields = indent + 2;
      dependencyIndent = null;
      continue;
    }
    const task = feature.tasks.at(-1);
    if (!task) continue;

    if (dependencyIndent !== null && indent >= dependencyIndent && content.startsWith("- ")) {
      task.dependencies.push(scalar(content.slice(2)));
      continue;
    }
    dependencyIndent = null;
    if (indent !== taskFields) continue;
    const pair = split(content);
    if (!pair) continue;
    const [key, raw] = pair;
    const value = scalar(raw);
    if (key === "title") task.title = value;
    else if (key === "owner") task.owner = value;
    else if (key === "state") task.state = value;
    else if (key === "attempts") task.attempts = /^\d+$/.test(value) ? Number(value) : 0;
    else if (key === "bugs") task.bugs = inlineList(value) ?? task.bugs;
    else if (key === "depends_on") {
      const list = inlineList(value);
      if (list) task.dependencies = list;
      else if (value === "") dependencyIndent = indent;
    }
  }
  return project;
}
