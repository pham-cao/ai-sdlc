"use strict";

const dashboard = document.getElementById("dashboard");
const template = document.getElementById("night-shift");
const picker = document.getElementById("repo-picker");
const repoPath = document.getElementById("repo-path");
const repoError = document.getElementById("repo-error");
const folders = document.getElementById("repo-folders");
const chooseRepo = document.getElementById("choose-repo");

let repo = localStorage.getItem("sdlc-night-shift-repo") || "";
let directory;
let snapshot = {};
let lastPayload;
let revision = 0;
let terminalStatus = "";
const terminal = new EmbeddedTerminal(status => {
  terminalStatus = status;
  updateTerminalButton();
});
const selection = { feature: null, task: Object.create(null) };

function read(scope, expression) {
  return expression.trim().split(".").reduce((value, name) => value?.[name], scope);
}

function interpolate(template, scope) {
  return template.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, key) => String(read(scope, key) ?? ""));
}

function value(node, attribute, scope) {
  const expression = /^\{\{\s*([^{}]+?)\s*\}\}$/.exec(node.getAttribute(attribute) || "");
  return expression ? read(scope, expression[1]) : undefined;
}

const svgAttributes = {
  "view-box": "viewBox", "preserve-aspect-ratio": "preserveAspectRatio",
  "ref-x": "refX", "ref-y": "refY", "marker-width": "markerWidth", "marker-height": "markerHeight"
};

function populate(nodes, scope, parent) {
  for (const node of nodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      parent.append(document.createTextNode(interpolate(node.textContent, scope)));
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const tag = node.localName;
    if (tag === "sc-for") {
      const alias = node.getAttribute("as");
      for (const row of value(node, "list", scope) || []) {
        populate(node.childNodes, { ...scope, [alias]: row }, parent);
      }
      continue;
    }
    if (tag === "sc-if") {
      if (value(node, "value", scope)) populate(node.childNodes, scope, parent);
      continue;
    }
    const element = document.createElementNS(node.namespaceURI, tag.replace(/^sc-raw-/, ""));
    for (const {name, value: raw} of node.attributes) {
      if (name === "sc-camel-on-click") {
        const action = value(node, name, scope);
        if (typeof action === "function") {
          element.addEventListener("click", action);
          if (tag === "sc-raw-tr") {
            element.tabIndex = 0;
            element.addEventListener("keydown", event => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                action();
              }
            });
          }
        }
      } else {
        const property = name.startsWith("sc-camel-") ? svgAttributes[name.slice(9)] : name;
        if (property) element.setAttribute(property, interpolate(raw, scope));
      }
    }
    populate(node.childNodes, scope, element);
    parent.append(element);
  }
}

function render() {
  const scrollRegions = "[style*='overflow-x'], .ns-agents, .ns-agent-list";
  const scroll = Array.from(dashboard.querySelectorAll(scrollRegions), node => [node.scrollLeft, node.scrollTop]);
  const focused = document.activeElement;
  const focusKey = dashboard.contains(focused)
    ? Array.from(dashboard.querySelectorAll("button, tr[tabindex]")).indexOf(focused)
    : -1;
  const fragment = document.createDocumentFragment();
  const values = dashboardValues(snapshot, selection, {
    feature(slug) { selection.feature = slug; render(); },
    task(slug, id) { selection.task[slug] = id; render(); }
  });
  populate(template.content.childNodes, values, fragment);
  const terminalFocused = terminal.surface.contains(focused);
  fragment.querySelector("[data-terminal-mount]").append(terminal.surface);
  dashboard.replaceChildren(fragment);
  if (terminalFocused) terminal.widget?.focus();
  updateTerminalButton();
  dashboard.querySelectorAll(scrollRegions).forEach((node, index) => {
    const [left, top] = scroll[index] || [0, 0];
    node.scrollTo(left, top);
  });
  dashboard.querySelectorAll("button, tr[tabindex]")[focusKey]?.focus({preventScroll:true});
}

async function request(route, path, method = "GET") {
  const response = await fetch(route + (path ? "?path=" + encodeURIComponent(path) : ""), { cache:"no-store", method });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Không đọc được dữ liệu local.");
  return data;
}

async function refresh() {
  const stamp = revision;
  try {
    const next = await request("/api/status", repo);
    if (stamp !== revision) return;
    const payload = JSON.stringify(next);
    if (payload !== lastPayload) {
      snapshot = next;
      lastPayload = payload;
      render();
    }
  } catch (error) {
    if (stamp !== revision) return;
    dashboard.querySelector("[data-open-repos]")?.setAttribute("title", error.message);
  }
}

let browseVersion = 0;
let pathEditVersion = 0;
repoPath.addEventListener("input", () => { pathEditVersion++; });
async function browse(path) {
  const stamp = ++browseVersion;
  const edit = pathEditVersion;
  repoError.textContent = "";
  chooseRepo.disabled = true;
  try {
    const result = await request("/api/repos", path);
    if (stamp !== browseVersion) return;
    directory = result;
    if (edit === pathEditVersion) repoPath.value = directory.path;
    chooseRepo.disabled = !directory.repo;
    document.getElementById("repo-parent").disabled = !directory.parent;
    folders.replaceChildren(...directory.folders.map(folder => {
      const button = document.createElement("button");
      button.textContent = (folder.repo ? "▸ Repo  " : "  Thư mục  ") + folder.name;
      button.addEventListener("click", () => browse(folder.path));
      return button;
    }));
  } catch (error) {
    if (stamp === browseVersion) repoError.textContent = error.message;
  }
}

function updateTerminalButton() {
  const button = dashboard.querySelector("[data-open-terminal]");
  if (!button) return;
  button.disabled = !snapshot.path;
  dashboard.querySelector("[data-terminal-status]").textContent = terminalStatus;
  dashboard.querySelector("[data-close-terminal]").hidden = terminal.surface.hidden;
  dashboard.querySelector("[data-terminal-hint]").hidden = !terminal.surface.hidden;
}

dashboard.addEventListener("click", event => {
  if (event.target.closest("[data-open-terminal]")) {
    if (snapshot.path) terminal.open(snapshot.path);
    return;
  }
  if (event.target.closest("[data-close-terminal]")) {
    terminal.close();
    dashboard.querySelector("[data-open-terminal]")?.focus();
    return;
  }
  if (!event.target.closest("[data-open-repos]")) return;
  picker.showModal();
  browse(repo || snapshot.path);
});
document.getElementById("repo-path-form").addEventListener("submit", event => {
  event.preventDefault();
  browse(repoPath.value.trim());
});
document.getElementById("repo-home").addEventListener("click", () => browse(directory?.home));
document.getElementById("repo-parent").addEventListener("click", () => browse(directory?.parent));
document.getElementById("repo-initial").addEventListener("click", () => browse(directory?.initial));
document.getElementById("close-picker").addEventListener("click", () => picker.close());
chooseRepo.addEventListener("click", async () => {
  const path = directory?.path;
  if (!path) return;
  chooseRepo.disabled = true;
  try {
    const next = await request("/api/status", path);
    revision++;
    if (snapshot.path !== next.path) terminal.close();
    repo = next.path;
    localStorage.setItem("sdlc-night-shift-repo", repo);
    snapshot = next;
    lastPayload = JSON.stringify(next);
    selection.feature = null;
    selection.task = Object.create(null);
    picker.close();
    render();
    dashboard.querySelector("[data-open-repos]")?.focus();
  } catch (error) {
    repoError.textContent = error.message;
    chooseRepo.disabled = false;
  }
});

render();
async function poll() {
  await refresh();
  window.setTimeout(poll, 650);
}
poll();
