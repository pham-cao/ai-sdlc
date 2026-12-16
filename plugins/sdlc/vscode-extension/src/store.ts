import fs from "node:fs";
import path from "node:path";
import * as vscode from "vscode";
import { readSnapshot, type Snapshot } from "./snapshot.ts";

const POLL_MS = 2000;

// Holds the latest project snapshot and tells listeners when it changes.
// Project files are watched; the Claude transcript lives outside the
// workspace, so a slow poll covers token usage.
export class Store implements vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<Snapshot | undefined>();
  readonly onDidChange = this.emitter.event;
  private readonly disposables: vscode.Disposable[] = [this.emitter];
  private timer: NodeJS.Timeout | undefined;
  private debounce: NodeJS.Timeout | undefined;
  private payload = "";
  private current: Snapshot | undefined;
  private watching: string | undefined;
  private watchers: vscode.Disposable[] = [];

  constructor(private readonly agentsDirectory: string) {
    this.disposables.push(vscode.workspace.onDidChangeWorkspaceFolders(() => this.refresh()));
    this.timer = setInterval(() => this.refresh(), POLL_MS);
    this.refresh();
  }

  get snapshot(): Snapshot | undefined {
    return this.current;
  }

  get directory(): string | undefined {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const withStatus = folders.find(folder =>
      fs.existsSync(path.join(folder.uri.fsPath, "docs", "project", "status.yaml")));
    return (withStatus ?? folders[0])?.uri.fsPath;
  }

  refresh(): void {
    const directory = this.directory;
    this.watch(directory);
    let next: Snapshot | undefined;
    if (directory) {
      try {
        next = readSnapshot(directory, this.agentsDirectory);
      } catch (error) {
        console.error("SDLC: cannot read project state", error);
        return;
      }
    }
    const payload = JSON.stringify(next ?? null);
    if (payload === this.payload) return;
    this.payload = payload;
    this.current = next;
    this.emitter.fire(next);
  }

  private watch(directory: string | undefined): void {
    if (directory === this.watching) return;
    this.watching = directory;
    this.watchers.forEach(watcher => watcher.dispose());
    this.watchers = [];
    if (!directory) return;
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(directory));
    if (!folder) return;
    for (const glob of ["docs/project/**", ".claude/sdlc-activity.local/**"]) {
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, glob));
      const later = () => {
        clearTimeout(this.debounce);
        this.debounce = setTimeout(() => this.refresh(), 150);
      };
      this.watchers.push(watcher, watcher.onDidChange(later), watcher.onDidCreate(later), watcher.onDidDelete(later));
    }
  }

  dispose(): void {
    clearInterval(this.timer);
    clearTimeout(this.debounce);
    this.watchers.forEach(watcher => watcher.dispose());
    this.disposables.forEach(disposable => disposable.dispose());
  }
}
