import path from "node:path";
import * as vscode from "vscode";
import { DashboardPanel } from "./panel.ts";
import { Store } from "./store.ts";
import { PmTree } from "./tree.ts";

export function activate(context: vscode.ExtensionContext): void {
  const store = new Store(path.join(context.extensionPath, "agents"));
  const tree = new PmTree(store);
  const view = vscode.window.createTreeView("sdlc.pm", { treeDataProvider: tree });
  tree.attach(view);

  context.subscriptions.push(
    store, tree, view,
    vscode.commands.registerCommand("sdlc.openDashboard", () => DashboardPanel.show(context, store)),
    vscode.commands.registerCommand("sdlc.refresh", () => store.refresh()),
    vscode.commands.registerCommand("sdlc.openStatus", async () => {
      const directory = store.directory;
      if (!directory) return;
      const file = vscode.Uri.file(path.join(directory, "docs", "project", "status.yaml"));
      try {
        await vscode.window.showTextDocument(file);
      } catch {
        void vscode.window.showWarningMessage("Chưa có docs/project/status.yaml. Chạy /sdlc:pm trước.");
      }
    }),
    // Start Claude Code in the integrated terminal, then run /sdlc:pm there.
    vscode.commands.registerCommand("sdlc.openPmTerminal", () => {
      const directory = store.directory;
      if (!directory) {
        void vscode.window.showWarningMessage("Hãy mở một thư mục project trước.");
        return;
      }
      const existing = vscode.window.terminals.find(terminal => terminal.name === "sdlc:pm");
      (existing ?? vscode.window.createTerminal({ name: "sdlc:pm", cwd: directory })).show();
    }),
  );
}

export function deactivate(): void {}
