import type { Feature, Snap, Task } from '../types'

// Reads the block structure of the PM's status template
// (skills/pm/templates/status.yaml). Not a general YAML parser. A port of the
// VS Code extension's src/status.ts, which this mod replaces for the terminal.

export const emptySnap = (): Snap => ({
  found: false,
  project: '',
  state: '',
  waiting: '',
  phase: '',
  current: '',
  features: [],
})

export function scalar(raw: string): string {
  const value = raw.trim()
  const quote = value[0]
  if (quote === "'" || quote === '"') {
    const end = value.lastIndexOf(quote)
    if (end > 0) return value.slice(1, end)
  }
  const comment = value.indexOf(' #')
  return (comment >= 0 ? value.slice(0, comment) : value).trim()
}

function inlineList(value: string): string[] | null {
  if (!value.startsWith('[') || !value.endsWith(']')) return null
  return value.slice(1, -1).split(',').map(scalar).filter(id => id !== '')
}

function split(content: string): [string, string] | null {
  const at = content.indexOf(':')
  return at < 0 ? null : [content.slice(0, at), content.slice(at + 1)]
}

// Commas outside quotes, [lists] and {maps}.
function splitTopLevel(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '[' || c === '{') depth++
    else if (c === ']' || c === '}') depth--
    else if (c === ',' && depth === 0) {
      parts.push(text.slice(start, i))
      start = i + 1
    }
  }
  parts.push(text.slice(start))
  return parts
}

// `{slug: x, phase: done, pr: "url"}`: how the PM archives a finished feature.
function flowMapping(content: string): Map<string, string> | null {
  const trimmed = content.trim()
  const end = trimmed.lastIndexOf('}')
  if (!trimmed.startsWith('{') || end < 0) return null
  const fields = new Map<string, string>()
  for (const part of splitTopLevel(trimmed.slice(1, end))) {
    const pair = split(part.trim())
    if (pair) fields.set(pair[0].trim(), pair[1].trim())
  }
  return fields
}

const bool = (value: string): boolean | null => {
  const v = scalar(value)
  return v === 'true' ? true : v === 'false' ? false : null
}
const count = (value: string) => (/^\d+$/.test(scalar(value)) ? Number(scalar(value)) : 0)

function featureFrom(f: Map<string, string>): Feature {
  return {
    slug: scalar(f.get('slug') ?? ''),
    phase: scalar(f.get('phase') ?? ''),
    hasUi: bool(f.get('has_ui') ?? ''),
    pr: scalar(f.get('pr') ?? ''),
    tasks: [],
  }
}

function taskFrom(f: Map<string, string>): Task {
  return {
    id: scalar(f.get('id') ?? ''),
    title: scalar(f.get('title') ?? ''),
    owner: scalar(f.get('owner') ?? ''),
    state: scalar(f.get('state') ?? ''),
    deps: inlineList(scalar(f.get('depends_on') ?? '')) ?? [],
    attempts: count(f.get('attempts') ?? ''),
  }
}

export function parseStatus(source: string): Snap {
  const snap = emptySnap()
  snap.found = true
  let inFeatures = false
  let tasksIndent: number | null = null
  let depIndent: number | null = null
  let taskFields = 0

  for (const line of source.split(/\r?\n/)) {
    const content = line.trimStart()
    if (content === '' || content.startsWith('#')) continue
    const indent = line.length - content.length

    if (indent === 0 && !content.startsWith('-')) {
      inFeatures = content.startsWith('features:')
      tasksIndent = null
      depIndent = null
      const pair = split(content)
      if (pair) {
        const [key, value] = pair
        if (key === 'current_feature') snap.current = scalar(value)
        else if (key === 'project') snap.project = scalar(value)
        else if (key === 'phase') snap.phase = scalar(value)
        else if (key === 'state') snap.state = scalar(value)
        else if (key === 'waiting_for') snap.waiting = scalar(value)
      }
    }
    if (!inFeatures) continue

    const flow = content.startsWith('- {') ? flowMapping(content.slice(2)) : null
    if (flow?.has('slug')) {
      snap.features.push(featureFrom(flow))
      tasksIndent = null
      depIndent = null
      continue
    }
    if (content.startsWith('- slug:')) {
      snap.features.push({
        slug: scalar(content.slice(7)),
        phase: '',
        hasUi: null,
        pr: '',
        tasks: [],
      })
      tasksIndent = null
      depIndent = null
      continue
    }
    const feature = snap.features[snap.features.length - 1]
    if (!feature) continue

    if (content.startsWith('tasks:')) {
      tasksIndent = indent
      depIndent = null
      continue
    }
    if (tasksIndent === null) {
      const pair = split(content)
      if (pair) {
        const [key, raw] = pair
        if (key === 'phase') feature.phase = scalar(raw)
        else if (key === 'has_ui') feature.hasUi = bool(raw)
        else if (key === 'pr') feature.pr = scalar(raw)
      }
      continue
    }
    if (indent < tasksIndent || (indent === tasksIndent && !content.startsWith('-'))) {
      tasksIndent = null
      continue
    }
    if (flow?.has('id')) {
      feature.tasks.push(taskFrom(flow))
      depIndent = null
      continue
    }
    if (content.startsWith('- id:')) {
      feature.tasks.push({
        id: scalar(content.slice(5)),
        title: '',
        owner: '',
        state: '',
        deps: [],
        attempts: 0,
      })
      taskFields = indent + 2
      depIndent = null
      continue
    }
    const task = feature.tasks[feature.tasks.length - 1]
    if (!task) continue

    if (depIndent !== null && indent >= depIndent && content.startsWith('- ')) {
      task.deps.push(scalar(content.slice(2)))
      continue
    }
    depIndent = null
    if (indent !== taskFields) continue
    const pair = split(content)
    if (!pair) continue
    const [key, raw] = pair
    const value = scalar(raw)
    if (key === 'title') task.title = value
    else if (key === 'owner') task.owner = value
    else if (key === 'state') task.state = value
    else if (key === 'attempts') task.attempts = count(raw)
    else if (key === 'depends_on') {
      const list = inlineList(value)
      if (list) task.deps = list
      else if (value === '') depIndent = indent
    }
  }
  return snap
}

// specs/<slug>/tasks.md: `## T1: title`, `Owner: fe`, `Depends on: none | T1, T2`.
// Used for a feature whose tasks the PM removed from status.yaml when archiving it.
export function parseTasksMarkdown(source: string, state: string): Task[] {
  const tasks: Task[] = []
  for (const line of source.split(/\r?\n/)) {
    const heading = /^##\s+([A-Za-z]+\d+[A-Za-z]*)\s*:\s*(.*)$/.exec(line)
    if (heading) {
      tasks.push({ id: heading[1] ?? '', title: (heading[2] ?? '').trim(), owner: '', state, deps: [], attempts: 0 })
      continue
    }
    const task = tasks[tasks.length - 1]
    const field = /^([A-Za-z ]+):\s*(.*)$/.exec(line)
    if (!task || !field) continue
    const key = (field[1] ?? '').trim().toLowerCase()
    const value = (field[2] ?? '').trim()
    if (key === 'owner') task.owner = value.split(/[\s|]/)[0] ?? ''
    else if (key === 'depends on' && !/^none\b/i.test(value)) {
      task.deps = value.replace(/\([^)]*\)/g, ' ').match(/\b[A-Za-z]+\d+[A-Za-z]*\b/g) ?? []
    }
  }
  return tasks
}

// has_ui per backlog item in backlog.md: "3a. `drag-drop`" then "- has_ui: true".
export function backlogHasUi(source: string): Map<string, boolean> {
  const result = new Map<string, boolean>()
  let slug: string | null = null
  for (const line of source.split(/\r?\n/)) {
    const item = /^\s*\d+[A-Za-z]*\.\s+`([^`]+)`/.exec(line)
    if (item) {
      slug = (item[1] ?? '').trim()
      continue
    }
    const field = /^\s*-\s*has_ui\s*:\s*(true|false)\b/i.exec(line)
    if (slug && field && !result.has(slug)) result.set(slug, (field[1] ?? '').toLowerCase() === 'true')
  }
  return result
}
