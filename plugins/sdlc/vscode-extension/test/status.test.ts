import assert from "node:assert/strict";
import { test } from "node:test";
import { parseStatus, scalar } from "../src/status.ts";

const SOURCE = `project: "Meeting rooms"
idea: ""
state: waiting_user        # running | waiting_user | done
waiting_for: "Approve the design for booking"
phase: features
current_feature: booking
trello:
  enabled: false
features:
  - slug: login
    phase: done
    pr: https://example.test/pr/1
  - slug: booking
    phase: build
    has_ui: true
    pr: ""
    tasks:
      - id: T1
        title: "Create schema: rooms"
        owner: be
        depends_on: []
        state: done
        attempts: 1
        bugs: [BUG-001, BUG-002]
      - id: T2
        title: Booking API
        owner: be
        depends_on: [T1]
        state: doing
        attempts: 0
        bugs: []
      - id: T3
        title: Booking form
        owner: fe
        depends_on:
          - T1
          - T2
        state: todo
        attempts: 2
  - slug: reports
    phase: requirements
    has_ui: false
`;

test("reads project fields and strips comments and quotes", () => {
  const project = parseStatus(SOURCE);
  assert.equal(project.project, "Meeting rooms");
  assert.equal(project.state, "waiting_user");
  assert.equal(project.waiting, "Approve the design for booking");
  assert.equal(project.current, "booking");
  assert.equal(project.phase, "features");
});

test("reads features, including archived ones", () => {
  const { features } = parseStatus(SOURCE);
  assert.deepEqual(features.map(feature => feature.slug), ["login", "booking", "reports"]);
  assert.equal(features[0].phase, "done");
  assert.equal(features[0].pr, "https://example.test/pr/1");
  assert.equal(features[0].has_ui, null);
  assert.equal(features[1].has_ui, true);
  assert.equal(features[2].has_ui, false);
  assert.equal(features[2].tasks.length, 0);
});

test("reads tasks with inline and block dependency lists", () => {
  const [, booking] = parseStatus(SOURCE).features;
  assert.deepEqual(booking.tasks.map(task => task.id), ["T1", "T2", "T3"]);
  assert.equal(booking.tasks[0].title, "Create schema: rooms");
  assert.deepEqual(booking.tasks[0].bugs, ["BUG-001", "BUG-002"]);
  assert.deepEqual(booking.tasks[1].dependencies, ["T1"]);
  assert.deepEqual(booking.tasks[2].dependencies, ["T1", "T2"]);
  assert.equal(booking.tasks[2].attempts, 2);
  assert.equal(booking.tasks[2].owner, "fe");
});

test("does not read keys after the features block as feature fields", () => {
  const project = parseStatus(`features:\n  - slug: a\n    phase: build\nstate: done\nphase: done\n`);
  assert.equal(project.features[0].phase, "build");
  assert.equal(project.state, "done");
  assert.equal(project.phase, "done");
});

test("accepts CRLF line endings and an empty template", () => {
  assert.equal(parseStatus(SOURCE.replace(/\n/g, "\r\n")).features[1].tasks.length, 3);
  const empty = parseStatus('project: ""\nstate: running\nfeatures: []\n');
  assert.equal(empty.state, "running");
  assert.deepEqual(empty.features, []);
});

test("reads archived features written as one-line flow mappings", () => {
  // Shape the PM writes in "Feature wrap up", taken from a real project.
  const project = parseStatus(`state: running
current_feature: "login-mock"
features:
  - {slug: daily-task-log, phase: done, pr: "https://github.com/o/r/pull/1"}
  - {slug: day-navigation, phase: done, pr: "https://github.com/o/r/pull/2"}   # note
  - slug: login-mock
    phase: ux
    has_ui: true
    pr: ""
    trello_card: ""
    tasks: []
  # - slug: user-login
#   phase: requirements
`);
  assert.deepEqual(project.features.map(feature => feature.slug), ["daily-task-log", "day-navigation", "login-mock"]);
  assert.equal(project.features[0].phase, "done");
  assert.equal(project.features[0].pr, "https://github.com/o/r/pull/1");
  assert.equal(project.features[1].pr, "https://github.com/o/r/pull/2");
  assert.equal(project.features[2].phase, "ux");
  assert.equal(project.features[2].has_ui, true);
});

test("reads tasks written as flow mappings", () => {
  const [feature] = parseStatus(`features:
  - slug: a
    tasks:
      - {id: T1, title: "Schema, rooms # 1", owner: be, depends_on: [], state: done, attempts: 1, bugs: [BUG-001]}
      - {id: T2, title: API, owner: be, depends_on: [T1, T0], state: doing}
`).features;
  assert.equal(feature.tasks.length, 2);
  assert.equal(feature.tasks[0].title, "Schema, rooms # 1");
  assert.deepEqual(feature.tasks[0].bugs, ["BUG-001"]);
  assert.equal(feature.tasks[0].attempts, 1);
  assert.deepEqual(feature.tasks[1].dependencies, ["T1", "T0"]);
  assert.equal(feature.tasks[1].state, "doing");
});

test("scalar handles quotes and trailing comments", () => {
  assert.equal(scalar(' "a # b" '), "a # b");
  assert.equal(scalar("x # note"), "x");
  assert.equal(scalar("'"), "'");
});
