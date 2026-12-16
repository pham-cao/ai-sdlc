"use strict";

const vscode = acquireVsCodeApi();
const dashboard = document.getElementById("dashboard");
const template = document.getElementById("night-shift");

let snapshot = vscode.getState()?.snapshot ?? {};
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
  const focusables = "button, tr[tabindex]";
  const focusKey = dashboard.contains(document.activeElement)
    ? Array.from(dashboard.querySelectorAll(focusables)).indexOf(document.activeElement)
    : -1;
  const fragment = document.createDocumentFragment();
  const values = dashboardValues(snapshot, selection, {
    feature(slug) { selection.feature = slug; render(); },
    task(slug, id) { selection.task[slug] = id; render(); }
  });
  populate(template.content.childNodes, values, fragment);
  dashboard.replaceChildren(fragment);
  dashboard.querySelectorAll(scrollRegions).forEach((node, index) => {
    const [left, top] = scroll[index] || [0, 0];
    node.scrollTo(left, top);
  });
  dashboard.querySelectorAll(focusables)[focusKey]?.focus({preventScroll: true});
}

window.addEventListener("message", ({ data }) => {
  if (data?.type !== "snapshot") return;
  snapshot = data.snapshot;
  vscode.setState({ snapshot });
  render();
});

render();
vscode.postMessage({ type: "ready" });
