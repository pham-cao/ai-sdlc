import * as vscode from "vscode";
import type { Snapshot } from "./snapshot.ts";
import type { Store } from "./store.ts";

interface Row {
  label: string;
  description?: string;
  icon: string;
  tooltip?: string;
  command?: string;
  children?: Row[];
}

const STATES: Record<string, string> = { todo: "todo", doing: "doing", done: "done", blocked: "blocked" };

export function rows(snapshot: Snapshot | undefined): Row[] {
  if (!snapshot?.found) return [];
  const { project, agents } = snapshot;
  const feature = project.features.find(item => item.slug === project.current) ?? project.features[0];
  const count = (state: string) => feature?.tasks.filter(task => task.state === state).length ?? 0;
  const waiting = project.state === "waiting_user";
  const running = agents.filter(agent => agent.activity.startsWith("RUN"));
  const result: Row[] = [{
    label: waiting ? "Cần bạn quyết" : `PM · ${project.state || "—"}`,
    description: waiting ? project.waiting || "PM đang chờ phản hồi" : project.project,
    icon: waiting ? "bell" : project.state === "running" ? "sync~spin" : project.state === "done" ? "check" : "circle-outline",
    tooltip: project.waiting,
    command: "sdlc.openDashboard",
  }];
  if (feature) {
    result.push({
      label: feature.slug,
      description: feature.phase,
      icon: "git-branch",
      command: "sdlc.openDashboard",
      children: feature.tasks.map(task => ({
        label: `${task.id} ${task.title}`,
        description: [STATES[task.state] ?? task.state, task.owner, task.attempts ? `${task.attempts}/3` : ""]
          .filter(Boolean).join(" · "),
        icon: task.state === "done" ? "pass" : task.state === "doing" ? "play-circle"
          : task.state === "blocked" ? "error" : "circle-outline",
      })),
    });
    result.push({
      label: "Tasks",
      description: `${count("done")}/${feature.tasks.length} xong · ${count("doing")} đang làm · ${count("blocked")} bị chặn`,
      icon: "checklist",
    });
  }
  result.push({
    label: "Agents",
    description: running.length ? `${running.length} đang chạy` : "không có agent chạy",
    icon: "hubot",
    children: running.map(agent => ({ label: agent.name, description: `${agent.activity} · ${agent.model}`, icon: "play" })),
  });
  return result;
}

export class PmTree implements vscode.TreeDataProvider<Row>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  private readonly subscription: vscode.Disposable;
  view: vscode.TreeView<Row> | undefined;

  constructor(private readonly store: Store) {
    this.subscription = store.onDidChange(() => {
      this.emitter.fire();
      this.updateBadge();
    });
  }

  attach(view: vscode.TreeView<Row>): void {
    this.view = view;
    this.updateBadge();
  }

  private updateBadge(): void {
    if (!this.view) return;
    const waiting = this.store.snapshot?.project.state === "waiting_user";
    this.view.badge = waiting ? { value: 1, tooltip: "PM đang chờ bạn quyết" } : undefined;
  }

  getChildren(row?: Row): Row[] {
    return row ? row.children ?? [] : rows(this.store.snapshot);
  }

  getTreeItem(row: Row): vscode.TreeItem {
    const item = new vscode.TreeItem(
      row.label,
      row.children?.length ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None,
    );
    item.description = row.description;
    item.tooltip = row.tooltip ?? (row.description ? `${row.label} · ${row.description}` : row.label);
    item.iconPath = new vscode.ThemeIcon(row.icon);
    if (row.command) item.command = { command: row.command, title: row.label };
    return item;
  }

  dispose(): void {
    this.subscription.dispose();
    this.emitter.dispose();
  }
}
