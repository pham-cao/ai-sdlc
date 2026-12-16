import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { parseStatus } from "../src/status.ts";

const media = path.resolve(import.meta.dirname, "..", "media");
const read = (name: string) => fs.readFileSync(path.join(media, name), "utf8");

const STATUS = `project: Meeting rooms
state: waiting_user
waiting_for: Approve the design for booking
phase: features
current_feature: booking
features:
  - slug: booking
    phase: build
    has_ui: true
    tasks:
      - id: T1
        title: Create schema
        owner: be
        depends_on: []
        state: done
      - id: T2
        title: Booking API
        owner: be
        depends_on: [T1]
        state: doing
`;

function load() {
  const dom = new JSDOM(
    `<main id="dashboard"></main><template id="night-shift">${read("template.html")}</template>`,
    { runScripts: "dangerously" },
  );
  const sent: any[] = [];
  const saved: any[] = [];
  // jsdom has no scrollTo; browsers do.
  dom.window.Element.prototype.scrollTo = () => {};
  Object.assign(dom.window, {
    acquireVsCodeApi: () => ({
      postMessage: (message: any) => sent.push(message),
      getState: () => undefined,
      setState: (state: any) => saved.push(state),
    }),
  });
  // Same as the webview: classic <script> elements, so top-level functions are global.
  for (const name of ["dashboard.js", "runtime.js"]) {
    const script = dom.window.document.createElement("script");
    script.textContent = read(name);
    dom.window.document.body.append(script);
  }
  return { dom, sent, saved };
}

const snapshot = () => ({
  path: "/work/rooms", repo: "rooms", found: true, updated: 1_700_000_000,
  project: parseStatus(STATUS),
  agents: [
    { name: "be", model: "sonnet", description: "Backend", activity: "RUN ×1" },
    { name: "qa", model: "sonnet", description: "QA", activity: "IDLE" },
  ],
  context: { session: "", usage: null }, usage_limits: null,
});

test("asks the extension host for data once it has started", () => {
  const { sent } = load();
  // Objects built inside jsdom have another realm's prototypes, so compare as JSON.
  assert.equal(JSON.stringify(sent), JSON.stringify([{ type: "ready" }]));
});

test("renders the project from a snapshot message", () => {
  const { dom, saved } = load();
  dom.window.dispatchEvent(new dom.window.MessageEvent("message", { data: { type: "snapshot", snapshot: snapshot() } }));
  const text = dom.window.document.getElementById("dashboard")!.textContent!;
  assert.match(text, /rooms/);
  assert.match(text, /booking/);
  assert.match(text, /Create schema/);
  assert.match(text, /Booking API/);
  assert.match(text, /1 việc cần bạn quyết/);
  assert.equal(saved.length, 1);
});

test("renders an empty state before the PM has created status.yaml", () => {
  const { dom } = load();
  dom.window.dispatchEvent(new dom.window.MessageEvent("message", {
    data: { type: "snapshot", snapshot: { ...snapshot(), found: false, project: parseStatus("") } },
  }));
  assert.match(dom.window.document.getElementById("dashboard")!.textContent!, /Chưa tìm thấy docs\/project\/status\.yaml/);
});

test("has no terminal, decisions or repo picker panel, and counts running agents", () => {
  const { dom } = load();
  dom.window.dispatchEvent(new dom.window.MessageEvent("message", { data: { type: "snapshot", snapshot: snapshot() } }));
  const document = dom.window.document;
  for (const selector of ["[data-open-terminal]", "[data-open-status]", "[data-open-repos]"]) {
    assert.equal(document.querySelector(selector), null, selector);
  }
  const text = document.getElementById("dashboard")!.textContent!;
  assert.doesNotMatch(text, /decisions\.md/);
  const kpis = document.querySelector(".ns-kpis")!.textContent!.replace(/\s+/g, " ");
  assert.match(kpis, /agents 1 đang chạy/);
});
