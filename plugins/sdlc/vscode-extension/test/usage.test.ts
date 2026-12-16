import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Activity } from "../src/activity.ts";
import { loadAgents } from "../src/agents.ts";
import { readSnapshot } from "../src/snapshot.ts";
import { directoryKey, parseTranscript, readContext, readLimits } from "../src/usage.ts";

const project = path.resolve(os.tmpdir(), "sdlc-repo");

const line = (value: object) => JSON.stringify(value);

function transcript(cwd: string) {
  return [
    line({ cwd, type: "assistant", message: { model: "old", usage: { input_tokens: 999 } } }),
    line({ cwd, type: "system", subtype: "compact_boundary" }),
    line({ cwd: "/other", type: "assistant", message: { model: "wrong", usage: { input_tokens: 888 } } }),
    line({ cwd, type: "user", message: { content: "current question" } }),
    line({
      cwd, type: "assistant", timestamp: "2026-01-01T00:00:00Z",
      message: {
        model: "current",
        usage: { input_tokens: 3, cache_read_input_tokens: 40, output_tokens: 4 },
        content: [{ type: "text", text: "current response" }],
      },
    }),
  ].join("\n");
}

test("reads usage for the project without copying transcript content", () => {
  const context = parseTranscript(transcript(project), project, "s1")!;
  assert.equal(context.usage?.cache_read, 40);
  assert.equal(context.usage?.input, 3);
  assert.ok(!JSON.stringify(context).includes("current response"));
  assert.equal(parseTranscript(transcript(project), path.resolve(os.tmpdir(), "unrelated"), "s1"), null);
});

test("ignores usage from before the last compaction", () => {
  const source = [
    line({ cwd: project, type: "assistant", message: { model: "old", usage: { input_tokens: 999 } } }),
    line({ cwd: project, type: "system", subtype: "compact_boundary" }),
    line({ cwd: project, type: "user", message: { content: "new" } }),
  ].join("\n");
  assert.equal(parseTranscript(source, project, "s1")!.usage, null);
});

test("skips sidechain and synthetic messages", () => {
  const source = [
    line({ cwd: project, type: "assistant", message: { model: "main", usage: { input_tokens: 5 } } }),
    line({ cwd: project, type: "assistant", isSidechain: true, message: { model: "sub", usage: { input_tokens: 7 } } }),
    line({ cwd: project, type: "assistant", message: { model: "<synthetic>", usage: { input_tokens: 9 } } }),
  ].join("\n");
  assert.equal(parseTranscript(source, project, "s1")!.usage?.model, "main");
});

test("directoryKey replaces every non-alphanumeric character", () => {
  assert.equal(directoryKey("D:\\tools\\ai-sdlc"), "D--tools-ai-sdlc");
  assert.equal(directoryKey("/home/me/my.repo"), "-home-me-my-repo");
});

function scratch() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "sdlc-test-"));
}

test("activity counts running and finished agents per role", () => {
  const dir = scratch();
  const session = path.join(dir, ".claude", "sdlc-activity.local", "sess1");
  fs.mkdirSync(session, { recursive: true });
  fs.writeFileSync(path.join(session, "a1.state"), "be\trunning\n");
  fs.writeFileSync(path.join(session, "a2.state"), "be\trunning\n");
  fs.writeFileSync(path.join(session, "a3.state"), "qa\tfinished\n");
  fs.writeFileSync(path.join(session, "ignored.txt"), "ba\trunning\n");
  const activity = Activity.read(dir);
  assert.equal(activity.label("be"), "RUN ×2");
  assert.equal(activity.label("qa"), "END ×1");
  assert.equal(activity.label("ba"), "IDLE");
  assert.equal(activity.running(), 2);
  assert.ok(activity.sessionActive("sess1"));
  assert.equal(Activity.read(path.join(dir, "missing")).running(), 0);
});

test("readContext picks the newest transcript that belongs to the project", () => {
  const config = scratch();
  const directory = path.join(config, "projects", directoryKey(project));
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "sess1.jsonl"), transcript(project));
  const context = readContext(project, new Activity(), config);
  assert.equal(context.session, "sess1");
  assert.equal(context.usage?.model, "current");
  assert.equal(readContext(project, new Activity(), path.join(config, "none")).session, "");
});

test("readLimits prefers the most used fresh snapshot and drops stale ones and expired windows", () => {
  const dir = scratch();
  const usage = path.join(dir, ".claude", "sdlc-activity.local", "usage", "sess1");
  fs.mkdirSync(usage, { recursive: true });
  const now = 1_000_000;
  const write = (name: string, data: object) => fs.writeFileSync(path.join(usage, name), JSON.stringify(data));
  const base = { session_id: "sess1" };
  write("a.json", { ...base, updated_at: now - 10, windows: { five_hour: { used_percentage: 20, resets_at: now + 100 } } });
  write("b.json", { ...base, updated_at: now - 5, windows: { five_hour: { used_percentage: 35, resets_at: now + 100 },
    seven_day: { used_percentage: 50, resets_at: now - 1 } } });
  write("stale.json", { ...base, updated_at: now - 600, windows: { five_hour: { used_percentage: 90, resets_at: now + 100 } } });
  write("other.json", { ...base, session_id: "other", updated_at: now, windows: { five_hour: { used_percentage: 95, resets_at: now + 100 } } });
  const limits = readLimits(dir, "sess1", now)!;
  assert.equal(limits.windows.five_hour.used_percentage, 35);
  assert.equal(limits.windows.seven_day, undefined);
  assert.equal(readLimits(dir, "../escape", now), null);
});

test("loadAgents reads front matter for every role in the plugin", () => {
  const agents = loadAgents(path.resolve(import.meta.dirname, "..", "..", "agents"));
  const names = agents.map(agent => agent.name);
  for (const name of ["ba", "architect", "be", "fe", "qa", "reviewer", "ux"]) assert.ok(names.includes(name), name);
  assert.ok(agents.every(agent => agent.description && agent.model));
});

test("readSnapshot combines state and agent activity", () => {
  const dir = scratch();
  fs.mkdirSync(path.join(dir, "docs", "project"), { recursive: true });
  fs.writeFileSync(path.join(dir, "docs", "project", "status.yaml"), 'project: P\nstate: running\nfeatures: []\n');
  const agents = path.resolve(import.meta.dirname, "..", "..", "agents");
  const snapshot = readSnapshot(dir, agents);
  assert.equal(snapshot.found, true);
  assert.equal(snapshot.project.project, "P");
  assert.equal(snapshot.agents.find(agent => agent.name === "ba")?.activity, "IDLE");
  const missing = readSnapshot(scratch(), agents);
  assert.equal(missing.found, false);
  assert.equal(missing.updated, null);
});
