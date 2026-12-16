import fs from "node:fs";
import path from "node:path";

export class Activity {
  private roles = new Map<string, { running: number; finished: number }>();
  private activeSessions = new Set<string>();

  // Lifecycle hooks write `<role>\t<state>` to .claude/sdlc-activity.local/<session>/<agent>.state
  static read(project: string): Activity {
    const activity = new Activity();
    for (const session of entries(path.join(project, ".claude", "sdlc-activity.local"))) {
      for (const file of entries(session)) {
        if (path.extname(file) !== ".state") continue;
        let value: string;
        try { value = fs.readFileSync(file, "utf8"); } catch { continue; }
        const text = value.trimEnd();
        const at = text.indexOf("\t");
        if (at < 0) continue;
        const role = text.slice(0, at);
        const state = text.slice(at + 1);
        const counts = activity.roles.get(role) ?? { running: 0, finished: 0 };
        activity.roles.set(role, counts);
        if (state === "running") {
          counts.running++;
          activity.activeSessions.add(path.basename(session));
        } else if (state === "finished") {
          counts.finished++;
        }
      }
    }
    return activity;
  }

  sessionActive(id: string): boolean {
    return this.activeSessions.has(id);
  }

  running(): number {
    let total = 0;
    for (const counts of this.roles.values()) total += counts.running;
    return total;
  }

  label(role: string): string {
    const counts = this.roles.get(role);
    if (counts && counts.running > 0) return `RUN ×${counts.running}`;
    if (counts && counts.finished > 0) return `END ×${counts.finished}`;
    return "IDLE";
  }
}

function entries(directory: string): string[] {
  try {
    return fs.readdirSync(directory).map(name => path.join(directory, name));
  } catch {
    return [];
  }
}
