import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Snap } from '../types'
import { Dashboard, type Live } from './view'
import { backlogHasUi, emptySnap, parseStatus, parseTasksMarkdown } from './status'

const PANE = 'night-shift'
const DOCS = 'docs/project'
const POLL_MS = 2000

// Change the tag when Snap's fields change: it declines what an earlier
// version stored, which outlives a reload.
const snapshot = atom({ plugin: 'night-shift', key: 'snap' } as const, emptySnap(), {
  shape: 'snap-1',
})

// Agents and usage change faster than anyone edits a file and are not stored:
// they are read from the engine on every poll and kept in the module.
let live: Live = { agents: [], context: null, limits: [] }

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'night-shift',
      description: 'Show the SDLC PM monitor: pipeline, tasks, agents and usage',
    })

    const refresh = async () => {
      const fresh = await load($)
      const before = JSON.stringify(await read($, snapshot))
      if (JSON.stringify(fresh) !== before) await update($, snapshot, () => fresh)
      const agents = (await $.agent.list())
        .filter(a => a.status === 'running' || a.status === 'waiting')
        .map(a => ({ type: a.type, description: a.description, status: a.status }))
      const usage = await $.session.usage().catch(() => null)
      const changed = JSON.stringify([agents, usage?.context, usage?.rateLimits])
      live = {
        agents,
        context: usage?.context ?? null,
        limits: usage?.rateLimits ?? [],
      }
      if (changed !== lastLive) {
        lastLive = changed
        await $.ui.invalidate('ui.render')
      }
    }
    let lastLive = ''
    await refresh()
    $.clock.every(POLL_MS, refresh)

    // Open the pane only in a project the PM already works in.
    if ((await read($, snapshot)).found) void $.ui.open({ id: PANE, title: 'Night Shift' })
    return next(e)
  })

  on('command.run', { command: 'night-shift' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Night Shift' })
    return { text: 'Night Shift pane opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const snap = await read($, snapshot)
    if (!snap.found) {
      return (
        <Box flexDirection="column">
          <Text dimColor>No docs/project/status.yaml in this folder.</Text>
          <Text dimColor>Run /sdlc:pm to start a project.</Text>
        </Box>
      )
    }
    return <Dashboard ui={{ Box, Text }} snap={snap} live={live} columns={e.props.bodyColumns} />
  })
}

// status.yaml, plus what the PM drops when it archives a feature: its tasks
// (kept in specs/<slug>/tasks.md) and has_ui (kept in backlog.md).
async function load($: EngineInterface): Promise<Snap> {
  let source: string
  try {
    source = await $.fs.read(`${DOCS}/status.yaml`)
  } catch {
    return emptySnap()
  }
  const snap = parseStatus(source)
  let backlog: Map<string, boolean> | undefined
  for (const f of snap.features) {
    if (!/^[A-Za-z0-9_-]+$/.test(f.slug)) continue
    if (f.tasks.length === 0) {
      const text = await $.fs.read(`${DOCS}/specs/${f.slug}/tasks.md`).catch(() => null)
      if (text !== null) f.tasks = parseTasksMarkdown(text, f.phase === 'done' ? 'done' : 'todo')
    }
    if (f.hasUi === null) {
      if (!backlog) backlog = backlogHasUi(await $.fs.read(`${DOCS}/backlog.md`).catch(() => ''))
      f.hasUi = backlog.get(f.slug) ?? null
    }
  }
  return snap
}
