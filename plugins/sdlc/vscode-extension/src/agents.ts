import fs from "node:fs";
import path from "node:path";

export interface AgentInfo {
  name: string;
  model: string;
  description: string;
}

function frontMatter(source: string): string {
  const lines = source.replace(/^﻿/, "").split(/\r?\n/);
  if (lines[0] !== "---") return "";
  const end = lines.indexOf("---", 1);
  return end < 0 ? "" : lines.slice(1, end).join("\n");
}

function field(metadata: string, key: string): string {
  for (const line of metadata.split("\n")) {
    const at = line.indexOf(":");
    if (at >= 0 && line.slice(0, at) === key) return line.slice(at + 1).trim();
  }
  return "";
}

export function loadAgents(directory: string): AgentInfo[] {
  let names: string[];
  try { names = fs.readdirSync(directory); } catch { return []; }
  return names
    .filter(name => name.endsWith(".md"))
    .sort()
    .flatMap(name => {
      try {
        const metadata = frontMatter(fs.readFileSync(path.join(directory, name), "utf8"));
        return [{
          name: path.basename(name, ".md"),
          model: field(metadata, "model"),
          description: field(metadata, "description"),
        }];
      } catch {
        return [];
      }
    });
}
