import type { Task } from "./status.ts";

// Reads the task list the architect writes to specs/<slug>/tasks.md:
//   ## T1: <title>
//   Owner: be | fe
//   Depends on: none | T1, T2
// Used when status.yaml has no tasks for a feature, for example after the PM
// archives a finished feature down to {slug, phase, pr}.
export function parseTasksMarkdown(source: string, state: string): Task[] {
  const tasks: Task[] = [];
  for (const line of source.split(/\r?\n/)) {
    const heading = /^##\s+([A-Za-z]+\d+[A-Za-z]*)\s*:\s*(.*)$/.exec(line);
    if (heading) {
      tasks.push({ id: heading[1], title: heading[2].trim(), owner: "", state, dependencies: [], attempts: 0, bugs: [] });
      continue;
    }
    const task = tasks.at(-1);
    if (!task) continue;
    const field = /^([A-Za-z ]+):\s*(.*)$/.exec(line);
    if (!field) continue;
    const key = field[1].trim().toLowerCase();
    const value = field[2].trim();
    if (key === "owner") task.owner = value.split(/[\s|]/)[0];
    else if (key === "depends on" && !/^none\b/i.test(value)) {
      // Keep only task ids; architects sometimes add a note, e.g. "T2 (both change src/app.js)".
      task.dependencies = value.replace(/\([^)]*\)/g, " ").match(/\b[A-Za-z]+\d+[A-Za-z]*\b/g) ?? [];
    }
  }
  return tasks;
}
