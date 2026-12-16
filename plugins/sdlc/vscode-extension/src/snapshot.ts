import fs from "node:fs";
import path from "node:path";
import { Activity } from "./activity.ts";
import { loadAgents } from "./agents.ts";
import { backlogHasUi } from "./backlog.ts";
import { emptyProject, parseStatus, type Project } from "./status.ts";
import { parseTasksMarkdown } from "./tasks.ts";
import { readContext, readLimits, type Context, type Limits } from "./usage.ts";

export interface Snapshot {
  path: string;
  repo: string;
  found: boolean;
  project: Project;
  updated: number | null;
  agents: { name: string; model: string; description: string; activity: string }[];
  context: Context;
  usage_limits: Limits | null;
}

function readOptional(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

// When the PM archives a finished feature it keeps only {slug, phase, pr}.
// Recover its tasks and has_ui from the files the roles wrote.
function fillArchivedFields(directory: string, project: Project): void {
  const docs = path.join(directory, "docs", "project");
  let backlog: Map<string, boolean> | undefined;
  for (const feature of project.features) {
    if (!/^[A-Za-z0-9_-]+$/.test(feature.slug)) continue;
    const specs = path.join(docs, "specs", feature.slug);
    if (feature.tasks.length === 0) {
      const source = readOptional(path.join(specs, "tasks.md"));
      if (source !== null) feature.tasks = parseTasksMarkdown(source, feature.phase === "done" ? "done" : "todo");
    }
    if (feature.has_ui === null) {
      backlog ??= backlogHasUi(readOptional(path.join(docs, "backlog.md")) ?? "");
      // The UX designer only runs for features with screens.
      feature.has_ui = backlog.get(feature.slug) ?? (fs.existsSync(path.join(specs, "ux")) ? true : null);
    }
  }
}

export function readSnapshot(directory: string, agentsDirectory: string): Snapshot {
  const statusFile = path.join(directory, "docs", "project", "status.yaml");
  let project = emptyProject();
  let found = false;
  let updated: number | null = null;
  try {
    project = parseStatus(fs.readFileSync(statusFile, "utf8"));
    updated = Math.floor(fs.statSync(statusFile).mtimeMs / 1000);
    found = true;
    fillArchivedFields(directory, project);
  } catch (error: any) {
    if (error?.code !== "ENOENT") throw error;
  }
  const activity = Activity.read(directory);
  const context = readContext(directory, activity);
  return {
    path: directory,
    repo: path.basename(directory),
    found,
    project,
    updated,
    agents: loadAgents(agentsDirectory).map(agent => ({ ...agent, activity: activity.label(agent.name) })),
    context,
    usage_limits: context.session ? readLimits(directory, context.session) : null,
  };
}
