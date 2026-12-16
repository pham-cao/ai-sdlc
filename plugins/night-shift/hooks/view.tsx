import type { Feature, Snap, Task } from '../types'

// Palette of the Night Shift dashboard.
const ACCENT = '#ff6a3d'
const DONE = '#b26b50'
const INK = undefined as string | undefined
const MUTED = '#8a8a86'
const LINE = '#8a8a86'

export type Live = {
  agents: { type: string; description: string; status: string }[]
  context: { percent?: number; tokens?: number; window: number } | null
  limits: { kind: string; percentUsed: number; resetsAt?: string }[]
}

type Ui = {
  Box: any
  Text: any
}

const STAGES: [string, string][] = [
  ['requirements', 'Yêu cầu'],
  ['ux', 'UX'],
  ['design', 'Thiết kế'],
  ['test-design', 'Test plan'],
  ['build', 'Build'],
  ['test-report', 'Báo cáo'],
  ['release', 'PR'],
  ['done', 'Xong'],
]

const clip = (text: string, width: number) =>
  text.length <= width ? text : text.slice(0, Math.max(0, width - 1)) + '…'

// Layers of the dependency graph: a task sits one column right of its latest prerequisite.
export function layers(tasks: Task[]): Task[][] {
  const level = new Map<string, number>()
  const known = new Set(tasks.map(t => t.id))
  let rest = tasks.slice()
  const columns: Task[][] = []
  while (rest.length) {
    const ready = rest.filter(t => t.deps.every(d => !known.has(d) || level.has(d)))
    const take = ready.length ? ready : rest
    for (const t of take) {
      const at = Math.max(-1, ...t.deps.map(d => level.get(d) ?? -1)) + 1
      level.set(t.id, at)
      ;(columns[at] ??= []).push(t)
    }
    if (!ready.length) break
    rest = rest.filter(t => !level.has(t.id))
  }
  return columns.filter(Boolean)
}

function Panel({ ui, title, note, children, hot }: { ui: Ui; title: string; note?: string; children: any; hot?: boolean }) {
  const { Box, Text } = ui
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={hot ? ACCENT : LINE} paddingX={1}>
      <Box justifyContent="space-between">
        <Text bold color={INK}>
          {title.toUpperCase()}
        </Text>
        {note && <Text color={MUTED}>{note}</Text>}
      </Box>
      {children}
    </Box>
  )
}

function Meter({ ui, label, percent, detail }: { ui: Ui; label: string; percent: number; detail?: string }) {
  const { Box, Text } = ui
  const pct = Math.max(0, Math.min(100, Math.round(percent)))
  return (
    <Box flexDirection="column">
      <Box justifyContent="space-between">
        <Text color={MUTED}>{label}</Text>
        <Text bold color={pct >= 85 ? ACCENT : INK}>
          {pct}%
          {detail ? ` · ${detail}` : ''}
        </Text>
      </Box>
      <Box backgroundColor="userMessageBackground" height={1}>
        <Box width={`${pct}%`} backgroundColor={ACCENT} height={1} />
      </Box>
    </Box>
  )
}

function Card({ ui, task, width }: { ui: Ui; task: Task; width: number }) {
  const { Box, Text } = ui
  const doing = task.state === 'doing'
  const blocked = task.state === 'blocked'
  const done = task.state === 'done'
  const border = doing ? ACCENT : blocked ? '#ff3b30' : done ? DONE : LINE
  const ink = doing ? ACCENT : done ? MUTED : INK
  const inner = width - 4
  return (
    <Box flexDirection="column" borderStyle={doing ? 'bold' : 'round'} borderColor={border} paddingX={1} width={width}>
      <Box justifyContent="space-between">
        <Text bold color={ink}>
          {task.id}
        </Text>
        <Text color={doing ? ACCENT : MUTED}>
          {done ? 'XONG' : doing ? 'ĐANG LÀM' : blocked ? 'BỊ CHẶN' : 'CHƯA LÀM'}
        </Text>
      </Box>
      <Text color={ink}>{clip(task.title, inner)}</Text>
      <Text color={MUTED}>
        {clip(`${task.owner || '—'}${task.deps.length ? ' ← ' + task.deps.join(' ') : ''}`, inner - 4)}
        {'  '}
        {[0, 1, 2].map(i => (i < task.attempts ? '●' : '○')).join('')}
      </Text>
    </Box>
  )
}

export function Dashboard({ ui, snap, live, columns, compact }: { ui: Ui; snap: Snap; live: Live; columns: number; compact?: boolean }) {
  const { Box, Text } = ui
  const feature: Feature | undefined = snap.features.find(f => f.slug === snap.current) ?? snap.features[snap.features.length - 1]
  const waiting = snap.state === 'waiting_user'
  const tasks = feature?.tasks ?? []
  const count = (s: string) => tasks.filter(t => t.state === s).length
  const done = count('done')
  const running = live.agents.length

  if (compact) {
    return (
      <Box flexDirection="column">
        <Text bold color={ACCENT}>
          {snap.current || snap.project || "Night Shift"} · {snap.phase || "—"}
        </Text>
        <Text color={INK}>
          tasks {done}/{tasks.length} · agents {running}
          {waiting ? " · CHỜ BẠN" : ""}
        </Text>
      </Box>
    )
  }

  const wide = columns >= 100
  const tile = Math.floor((columns - 2) / (wide ? 6 : 3)) - 1
  const kpis: [string, string, string, boolean?][] = [
    ['backlog', String(snap.features.length), `${snap.features.filter(f => f.phase === 'done').length} xong`],
    ['tasks', `${done}/${tasks.length}`, `${count('doing')} doing`],
    ['chờ bạn', waiting ? '1' : '0', 'yêu cầu PM', waiting],
    ['chưa làm', String(count('todo')), 'trong kế hoạch'],
    ['bị chặn', String(count('blocked')), 'cần xử lý', count('blocked') > 0],
    ['agents', String(running), 'đang chạy', running > 0],
  ]

  const stages = STAGES.filter(([key]) => key !== 'ux' || feature?.hasUi !== false)
  const at = stages.findIndex(([key]) => key === feature?.phase)

  // Task graph: the columns that fit, starting so the active task is in view.
  const cardWidth = Math.max(20, Math.min(26, Math.floor((columns - 6) / (wide ? 4 : 2)) - 3))
  const cols = layers(tasks)
  const fit = Math.max(1, Math.floor((columns - 6) / (cardWidth + 3)))
  const focus = Math.max(0, cols.findIndex(c => c.some(t => t.state === 'doing' || t.state === 'blocked')))
  const first = Math.min(Math.max(0, focus - Math.floor(fit / 2)), Math.max(0, cols.length - fit))
  const shown = cols.slice(first, first + fit)

  return (
    <Box flexDirection="column" gap={1}>
      <Box justifyContent="space-between" borderStyle="round" borderColor={LINE} paddingX={1}>
        <Text bold color={INK}>
          <Text color={ACCENT}>▮ </Text>
          SDLC · PM DASHBOARD
        </Text>
        <Text color={MUTED}>
          {snap.project || '—'} · phase <Text color={INK}>{snap.phase || '—'}</Text> · <Text color={waiting ? ACCENT : INK}>{snap.state || '—'}</Text>
        </Text>
      </Box>

      <Panel ui={ui} title="Cần bạn quyết" hot={waiting} note={snap.current || undefined}>
        <Text color={waiting ? ACCENT : MUTED} wrap="wrap">
          {waiting ? snap.waiting || 'PM đang chờ phản hồi trong Claude Code.' : snap.found ? 'Không có yêu cầu đang chờ' : 'Chưa tìm thấy docs/project/status.yaml'}
        </Text>
      </Panel>

      <Box flexWrap="wrap" gap={0}>
        {kpis.map(([label, value, sub, hot]) => (
          <Box flexDirection="column" borderStyle="round" borderColor={hot ? ACCENT : LINE} paddingX={1} width={tile + 1}>
            <Text color={MUTED}>{label.toUpperCase()}</Text>
            <Text bold color={hot ? ACCENT : INK}>
              {value}
            </Text>
            <Text color={MUTED}>{clip(sub, tile - 3)}</Text>
          </Box>
        ))}
      </Box>

      <Panel ui={ui} title="Backlog" note={`${snap.features.length} features · theo ưu tiên`}>
        {snap.features.slice(-8).map((f, i, list) => {
          const n = snap.features.length - list.length + i + 1
          const active = f.slug === snap.current
          const stage = Math.max(0, STAGES.findIndex(([key]) => key === f.phase))
          return (
            <Text color={f.phase === 'done' ? MUTED : active ? ACCENT : INK} wrap="truncate">
              {String(n).padStart(2)} {active ? '▸' : ' '} {f.slug.padEnd(22)} {f.hasUi === false ? 'no UI ' : 'has_ui'}{' '}
              {STAGES.map((_, s) => (s <= stage ? '■' : '□')).join('')} {f.phase}
            </Text>
          )
        })}
      </Panel>

      {feature && (
        <Panel ui={ui} title="Workflow" note={feature.slug}>
          <Box flexWrap="wrap" gap={1} marginTop={0}>
            {stages.map(([key, label], i) => {
              const state = i < at || feature.phase === 'done' ? 'done' : i === at ? (waiting ? 'wait' : 'active') : 'todo'
              return (
                <Box
                  borderStyle="round"
                  borderColor={state === 'todo' ? LINE : state === 'done' ? DONE : ACCENT}
                  backgroundColor={state === 'active' ? ACCENT : undefined}
                  paddingX={1}
                >
                  <Text bold={state !== 'todo'} color={state === 'active' ? '#080808' : state === 'done' ? DONE : state === 'wait' ? ACCENT : MUTED}>
                    {state === 'done' ? '✓ ' : state === 'wait' ? '◆ ' : ''}
                    {label}
                  </Text>
                </Box>
              )
            })}
          </Box>
        </Panel>
      )}

      <Panel ui={ui} title="Task graph" note={`${feature?.slug ?? '—'} · XONG ${done}/${tasks.length}`}>
        {tasks.length === 0 && <Text color={MUTED}>Chưa có tasks.md. Architect tạo tasks sau khi bạn duyệt requirements.</Text>}
        {tasks.length > 0 && (
          <Box flexDirection="column">
            <Box>
              {first > 0 && <Text color={MUTED}>‹ {first} cột trước · </Text>}
              <Text color={MUTED}>
                cột {first + 1}–{first + shown.length} / {cols.length}
              </Text>
              {first + fit < cols.length && <Text color={MUTED}> · {cols.length - first - fit} cột sau ›</Text>}
            </Box>
            <Box alignItems="flex-start">
              {shown.map((col, i) => (
                <Box>
                  <Box flexDirection="column">
                    {col.map(t => (
                      <Card ui={ui} task={t} width={cardWidth} />
                    ))}
                  </Box>
                  {i < shown.length - 1 && <Text color={col.some(t => t.state === 'doing') ? ACCENT : LINE}> ─▶</Text>}
                </Box>
              ))}
            </Box>
          </Box>
        )}
      </Panel>

      <Box flexDirection={wide ? 'row' : 'column'} gap={1}>
        <Box flexGrow={1} flexDirection="column">
          <Panel ui={ui} title="Agents" note={`${running} đang chạy`}>
            {live.agents.length === 0 && <Text color={MUTED}>RẢNH · không có agent đang chạy</Text>}
            {live.agents.map(a => (
              <Box justifyContent="space-between" borderStyle="round" borderColor={ACCENT} paddingX={1}>
                <Text bold color={ACCENT} wrap="truncate">
                  {a.type.replace(/^sdlc:/, '')} <Text color={MUTED}>{clip(a.description, 24)}</Text>
                </Text>
                <Text bold backgroundColor={ACCENT} color="#080808">
                  {' '}
                  {a.status === 'waiting' ? 'CHỜ' : 'ĐANG CHẠY'}{' '}
                </Text>
              </Box>
            ))}
          </Panel>
        </Box>
        <Box flexGrow={1} flexDirection="column">
          <Panel ui={ui} title="Usage & Context Manager">
            {live.context?.percent !== undefined && (
              <Meter
                ui={ui}
                label="Context window"
                percent={live.context.percent}
                detail={live.context.tokens ? `${Math.round(live.context.tokens / 1000)}k / ${Math.round(live.context.window / 1000)}k` : undefined}
              />
            )}
            {live.limits.map(l => (
              <Meter ui={ui} label={l.kind === 'five_hour' ? 'Session · 5 giờ' : l.kind === 'seven_day' ? 'Weekly · 7 ngày' : l.kind} percent={l.percentUsed} detail={l.resetsAt ? `reset ${l.resetsAt.slice(11, 16)}` : undefined} />
            ))}
            {!live.context && live.limits.length === 0 && <Text color={MUTED}>Chưa có số liệu cho phiên này</Text>}
          </Panel>
        </Box>
      </Box>
    </Box>
  )
}
