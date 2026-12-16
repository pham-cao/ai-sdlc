import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Snap } from '../types'
import { DesktopDashboard, bandSvg } from './desktop'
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

  on('command.run', { command: 'night-shift' }, async ($, e) => {
    const r = await $.ui.open({ id: PANE, title: 'Night Shift' })
    const via = JSON.stringify((e as { presentation?: unknown }).presentation ?? null)
    return { text: r.isPlaced ? `Night Shift pane opened (presentation ${via}).` : `Night Shift pane not placed: ${r.reason}` }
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
    const ui = $.ui.resolve(e)
    if (e.surface !== 'terminal' && 'Svg' in ui && e.props.placement !== 'widget')
      return <DesktopDashboard ui={ui} snap={snap} live={live} columns={e.props.bodyColumns || 60} />
    return <Dashboard ui={{ Box, Text }} snap={snap} live={live} columns={e.props.bodyColumns || 80} compact={e.props.placement === 'widget'} />
  })
  // One row above the prompt: the feature, its task progress and a button for the pane.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const snap = await read($, snapshot)
    if (!snap.found || e.props.hasSurvey) return next(e)
    const drawn = await Promise.resolve(next(e)).catch(() => null)
    const below = drawn && typeof drawn === 'object' && (drawn as { type?: string }).type !== 'engine' ? drawn : null
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const open = <Button key="ns-open" label={`×${live.agents.length}`} plain onPress={() => void $.ui.open({ id: PANE, title: 'Night Shift' })} />
    const feature = snap.features.find(f => f.slug === snap.current) ?? snap.features[snap.features.length - 1]
    const tasks = feature?.tasks ?? []
    const done = tasks.filter(x => x.state === 'done').length
    if (e.surface !== 'terminal' && 'Svg' in ui) {
      const { Svg } = ui
      const W = Math.max(180, Math.min(1600, (e.props.bodyColumns || 100) * 8 - 64))
      return (
        <Box flexDirection="column">
          <Box flexDirection="row" alignItems="center" gap={1}>
            <Svg source={bandSvg(W, snap)} alt={`${feature?.slug ?? snap.project}: ${snap.phase}, ${done}/${tasks.length}`} width={W} height={22} />
            {open}
          </Box>
          {below}
        </Box>
      )
    }
    const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0
    const bar = `${'█'.repeat(Math.round(pct / 10))}${'░'.repeat(10 - Math.round(pct / 10))}`
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={2}>
          <Text color="#ff6a3d">● {feature?.slug ?? snap.project}</Text>
          <Text color="#ff6a3d">{bar}</Text>
          <Text bold>{snap.phase} · {done}/{tasks.length}</Text>
          {open}
        </Box>
        {below}
      </Box>
    )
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
