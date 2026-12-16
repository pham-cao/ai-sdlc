// Reads `has_ui` per feature from the BA's docs/project/backlog.md:
//   3a. `drag-drop` (in progress)
//      - has_ui: true
export function backlogHasUi(source: string): Map<string, boolean> {
  const result = new Map<string, boolean>();
  let slug: string | null = null;
  for (const line of source.split(/\r?\n/)) {
    const item = /^\s*\d+[A-Za-z]*\.\s+`([^`]+)`/.exec(line);
    if (item) {
      slug = item[1].trim();
      continue;
    }
    const field = /^\s*-\s*has_ui\s*:\s*(true|false)\b/i.exec(line);
    if (slug && field && !result.has(slug)) result.set(slug, field[1].toLowerCase() === "true");
  }
  return result;
}
