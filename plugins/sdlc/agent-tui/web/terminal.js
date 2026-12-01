"use strict";

class EmbeddedTerminal {
  constructor(notify) {
    this.notify = notify;
    this.surface = document.createElement("div");
    this.surface.className = "embedded-terminal";
    this.surface.hidden = true;
    this.pending = Promise.resolve();
    this.epoch = 0;
    this.observer = new ResizeObserver(() => this.fit());
    this.observer.observe(this.surface);
    addEventListener("pagehide", () => {
      if (this.id) navigator.sendBeacon(this.url("close", this.id));
    });
  }

  url(action, id) {
    return "/api/terminal/" + action + "?id=" + encodeURIComponent(id);
  }

  async post(url, body) {
    const result = await fetch(url, { method: "POST", body, cache: "no-store" });
    if (!result.ok) {
      const message = await result.json().catch(() => ({}));
      throw new Error(message.error || "Không kết nối được terminal.");
    }
    return result;
  }

  measure() {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    context.font = '13px "JetBrains Mono", monospace';
    const cellWidth = context.measureText("MMMMMMMMMM").width / 10;
    return [
      Math.max(2, Math.min(512, Math.floor((this.surface.clientWidth - 12) / cellWidth))),
      Math.max(2, Math.min(256, Math.floor(this.surface.clientHeight / 17)))
    ];
  }

  async open(path) {
    if (this.id) {
      this.widget.focus();
      return;
    }
    if (this.starting) return;
    this.starting = true;
    const epoch = ++this.epoch;
    this.notify("Đang mở…");
    this.surface.hidden = false;
    this.widget?.dispose();
    const [cols, rows] = this.measure();
    const widget = new Terminal({
      cols, rows, cursorBlink: true, scrollback: 4000, fontSize: 13,
      lineHeight: 1.2, fontFamily: '"JetBrains Mono", monospace',
      theme: {background:"#0a0a0a", foreground:"#e8e8e6", cursor:"#ff6a3d", selectionBackground:"#503026"}
    });
    this.widget = widget;
    widget.open(this.surface);
    try {
      const response = await this.post("/api/terminal/start?path=" + encodeURIComponent(path), JSON.stringify([cols, rows]));
      const { id } = await response.json();
      if (epoch !== this.epoch) {
        this.post(this.url("close", id)).catch(() => {});
        return;
      }
      this.id = id;
      widget.onData(data => this.send("input", new TextEncoder().encode(data)));
      widget.onResize(({cols, rows}) => this.send("resize", JSON.stringify([cols, rows])));
      this.notify("Đang chạy");
      this.fit();
      widget.focus();
      this.poll(id);
    } catch (error) {
      if (epoch === this.epoch) {
        widget.write("\r\n" + error.message + "\r\n");
        this.notify("Lỗi");
      }
    } finally {
      if (epoch === this.epoch) this.starting = false;
    }
  }

  send(action, data) {
    const id = this.id;
    if (!id) return;
    this.pending = this.pending.then(async () => {
      if (this.id !== id) return;
      if (action === "input") {
        for (let offset = 0; offset < data.length; offset += 16384) {
          if (this.id !== id) return;
          await this.post(this.url(action, id), data.slice(offset, offset + 16384));
        }
      } else {
        await this.post(this.url(action, id), data);
      }
    }).catch(error => {
      if (this.id === id) this.notify(error.message);
    });
  }

  fit() {
    if (!this.widget || !this.id || !this.surface.isConnected || this.surface.hidden) return;
    const [cols, rows] = this.measure();
    if (cols !== this.widget.cols || rows !== this.widget.rows) this.widget.resize(cols, rows);
  }

  async poll(id) {
    try {
      while (this.id === id) {
        const response = await this.post(this.url("output", id));
        const data = new Uint8Array(await response.arrayBuffer());
        if (this.id !== id) return;
        if (data.length) this.widget.write(data);
        if (response.headers.get("X-Terminal-Exited") === "true") {
          this.id = undefined;
          this.widget.write("\r\n[Phiên terminal đã kết thúc]\r\n");
          this.notify("Đã đóng");
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 90));
      }
    } catch (error) {
      if (this.id !== id) return;
      this.id = undefined;
      this.notify(error.message);
    }
  }

  close() {
    this.epoch++;
    const id = this.id;
    this.id = undefined;
    this.starting = false;
    this.widget?.dispose();
    this.widget = undefined;
    this.surface.hidden = true;
    this.notify("");
    if (id) this.post(this.url("close", id)).catch(() => {});
  }
}
