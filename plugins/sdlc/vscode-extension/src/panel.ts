import fs from "node:fs";
import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import type { Store } from "./store.ts";

export class DashboardPanel {
  private static current: DashboardPanel | undefined;
  private readonly disposables: vscode.Disposable[] = [];

  static show(context: vscode.ExtensionContext, store: Store): void {
    if (DashboardPanel.current) {
      DashboardPanel.current.panel.reveal();
      return;
    }
    const media = vscode.Uri.joinPath(context.extensionUri, "media");
    const panel = vscode.window.createWebviewPanel(
      "sdlc.dashboard", "Night Shift · SDLC PM", vscode.ViewColumn.Active,
      { enableScripts: true, localResourceRoots: [media] },
    );
    DashboardPanel.current = new DashboardPanel(panel, context, store, media);
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    context: vscode.ExtensionContext,
    private readonly store: Store,
    media: vscode.Uri,
  ) {
    panel.webview.html = html(panel.webview, media);
    const send = () => panel.webview.postMessage({ type: "snapshot", snapshot: store.snapshot ?? {} });
    this.disposables.push(
      panel.webview.onDidReceiveMessage(message => {
        if (message?.type === "ready") void send();
      }),
      store.onDidChange(() => void send()),
      panel.onDidDispose(() => this.dispose()),
    );
    context.subscriptions.push(this);
  }

  dispose(): void {
    DashboardPanel.current = undefined;
    this.panel.dispose();
    this.disposables.forEach(disposable => disposable.dispose());
  }
}

function html(webview: vscode.Webview, media: vscode.Uri): string {
  const nonce = randomBytes(16).toString("base64");
  const uri = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, name));
  const template = fs.readFileSync(vscode.Uri.joinPath(media, "template.html").fsPath, "utf8");
  const policy = [
    "default-src 'none'",
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `font-src ${webview.cspSource} data:`,
    `script-src 'nonce-${nonce}'`,
  ].join("; ");
  return `<!DOCTYPE html>
<html lang="vi"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Night Shift · SDLC PM</title>
<link rel="stylesheet" href="${uri("dashboard.css")}">
</head><body><main id="dashboard"></main>
<template id="night-shift">${template}</template>
<script nonce="${nonce}" src="${uri("dashboard.js")}"></script>
<script nonce="${nonce}" src="${uri("runtime.js")}"></script>
</body></html>`;
}
