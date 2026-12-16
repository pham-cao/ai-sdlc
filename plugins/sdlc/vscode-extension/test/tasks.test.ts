import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readSnapshot } from "../src/snapshot.ts";
import { backlogHasUi } from "../src/backlog.ts";
import { parseTasksMarkdown } from "../src/tasks.ts";

const TASKS = `# Tasks: group-header

Order: T1, T2, one after another.

## T1: "Quản lý nhóm" in the header
Owner: fe
Requirements: R1, R2
Depends on: none
Done when: tests pass; Owner: ignored inside text

## T8b: Perceptible flip motion (BUG-028) (done)
Owner: fe
Depends on: T1 (both change src/app.js)

## T5: Release version 1.5.0
Owner: be
Depends on: T1, T8b
`;

test("reads ids, titles, owners and dependencies from tasks.md", () => {
  const tasks = parseTasksMarkdown(TASKS, "done");
  assert.deepEqual(tasks.map(task => task.id), ["T1", "T8b", "T5"]);
  assert.equal(tasks[0].title, '"Quản lý nhóm" in the header');
  assert.equal(tasks[0].owner, "fe");
  assert.deepEqual(tasks[0].dependencies, []);
  assert.deepEqual(tasks[1].dependencies, ["T1"]);
  assert.deepEqual(tasks[2].dependencies, ["T1", "T8b"]);
  assert.equal(tasks[2].owner, "be");
  assert.ok(tasks.every(task => task.state === "done" && task.attempts === 0));
});

test("snapshot falls back to tasks.md only when status.yaml lists no tasks", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sdlc-tasks-"));
  const project = path.join(dir, "docs", "project");
  for (const slug of ["old", "live", "early"]) fs.mkdirSync(path.join(project, "specs", slug), { recursive: true });
  fs.writeFileSync(path.join(project, "specs", "old", "tasks.md"), TASKS);
  fs.writeFileSync(path.join(project, "specs", "live", "tasks.md"), TASKS);
  fs.writeFileSync(path.join(project, "status.yaml"), `state: running
features:
  - {slug: old, phase: done, pr: "x"}
  - slug: live
    phase: build
    tasks:
      - id: T1
        title: From status
        state: doing
  - slug: early
    phase: ux
    tasks: []
`);
  const { features } = readSnapshot(dir, path.join(dir, "no-agents")).project;
  assert.equal(features[0].tasks.length, 3);
  assert.equal(features[0].tasks[0].state, "done");
  assert.deepEqual(features[1].tasks.map(task => task.title), ["From status"]);
  assert.deepEqual(features[2].tasks, []);
});

test("backlogHasUi reads has_ui per backlog item", () => {
  const map = backlogHasUi("1. `a`\n   - has_ui: true\n3a. `b` (in progress)\n   - Goal: x\n   - has_ui: false (note)\n");
  assert.equal(map.get("a"), true);
  assert.equal(map.get("b"), false);
  assert.equal(map.has("c"), false);
});

test("archived features recover has_ui from backlog.md, then from a ux folder", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sdlc-ui-"));
  const project = path.join(dir, "docs", "project");
  fs.mkdirSync(path.join(project, "specs", "flip", "ux"), { recursive: true });
  fs.mkdirSync(path.join(project, "specs", "sync"), { recursive: true });
  fs.writeFileSync(path.join(project, "backlog.md"), "1. `log`\n   - has_ui: true\n2. `offline`\n   - has_ui: false\n");
  fs.writeFileSync(path.join(project, "status.yaml"), `features:
  - {slug: log, phase: done, pr: "1"}
  - {slug: offline, phase: done, pr: "2"}
  - {slug: flip, phase: done, pr: "3"}
  - {slug: sync, phase: done, pr: "4"}
  - slug: live
    phase: build
    has_ui: false
`);
  const features = readSnapshot(dir, path.join(dir, "no-agents")).project.features;
  assert.deepEqual(features.map(feature => feature.has_ui), [true, false, true, null, false]);
});
