import type { Feature, Snap, Task } from '../types'
import { layers, type Live } from './view'

// Desktop drawing: every section is one SVG card, like the dashboard it mirrors.
const ACCENT = '#ff6a3d'
const DONE = '#b26b50'
const RED = '#ff3b30'
const FONT = "-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',sans-serif"
const MONO = "'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace"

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

const CSS = `<style>
.t{fill:#1f1f1f}.s{fill:#6b6b68}.m{fill:#9a9a96}.card{fill:#f6f5f2;stroke:#e2e1dd}.tile{fill:#ecebe7}.trk{fill:#e4e3df}
.cd{fill:#fbfaf8;stroke:#d9d8d4}.ink{fill:#080808}.ln{stroke:#c9c8c4}
@media (prefers-color-scheme: dark){.t{fill:#e8e8e6}.s{fill:#9a9a96}.m{fill:#6a6a66}.card{fill:#101010;stroke:#2a2a28}.tile{fill:#1c1c1c}.trk{fill:#242422}
.cd{fill:#161616;stroke:#333331}.ln{stroke:#3a3a38}}
.live{animation:p 1.6s ease-in-out infinite}@keyframes p{50%{opacity:.35}}
@media (prefers-reduced-motion: reduce){.live{animation:none}}
</style>`

const xml = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)
const em = (ch: string) => (/[\s.,:;'|!il1()[\]]/.test(ch) ? 0.3 : /[A-ZĐ@%Mmw]/.test(ch) ? 0.72 : 0.56)
const width = (s: string, size: number) => [...s].reduce((w, ch) => w + em(ch) * size, 0)
const fit = (s: string, size: number, max: number) => {
  if (width(s, size) <= max) return s
  let out = ''
  for (const ch of s) {
    if (width(out + ch + '…', size) > max) break
    out += ch
  }
  return out + '…'
}
const svg = (W: number, H: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${CSS}${body}</svg>`

// A rounded card with a small-caps title and a note at its right.
const section = (W: number, H: number, title: string, note: string | undefined, body: string, hot = false) =>
  svg(
    W,
    H,
    `<rect class="card" x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="10"${hot ? ` style="stroke:${ACCENT}"` : ''}/>
<text class="t" x="14" y="22" font-family="${FONT}" font-size="11" font-weight="700" letter-spacing="1.2">${xml(title.toUpperCase())}</text>
${note ? `<text class="m" x="${W - 14}" y="22" text-anchor="end" font-family="${FONT}" font-size="11">${xml(fit(note, 11, W * 0.6))}</text>` : ''}
${body}`,
  )

const stateColor = (t: Task) => (t.state === 'doing' ? ACCENT : t.state === 'blocked' ? RED : t.state === 'done' ? DONE : '')
const stateWord = (t: Task) => (t.state === 'done' ? 'XONG' : t.state === 'doing' ? 'ĐANG LÀM' : t.state === 'blocked' ? 'BỊ CHẶN' : 'CHƯA LÀM')

function headerSvg(W: number, snap: Snap): string {
  const waiting = snap.state === 'waiting_user'
  const right = `${snap.project || '—'} · ${snap.phase || '—'} · ${snap.state || '—'}`
  const H = waiting ? 84 : 44
  return svg(
    W,
    H,
    `<rect class="card" x="0.5" y="0.5" width="${W - 1}" height="43" rx="10"/>
<rect x="14" y="14" width="8" height="16" rx="2" fill="${ACCENT}"/>
<text class="t" x="32" y="27" font-family="${FONT}" font-size="14" font-weight="700" letter-spacing="1">SDLC · PM DASHBOARD</text>
<text class="s" x="${W - 14}" y="27" text-anchor="end" font-family="${MONO}" font-size="11">${xml(fit(right, 11, W * 0.5))}</text>
${
  waiting
    ? `<rect x="0.5" y="48.5" width="${W - 1}" height="35" rx="10" fill="none" stroke="${ACCENT}" stroke-width="1.5"/>
<text x="14" y="70" fill="${ACCENT}" font-family="${FONT}" font-size="12" font-weight="600">CẦN BẠN QUYẾT  <tspan class="t" font-weight="400">${xml(fit(snap.waiting || 'PM đang chờ phản hồi trong Claude Code.', 12, W - 160))}</tspan></text>`
    : ''
}`,
  )
}

function kpiSvg(W: number, snap: Snap, feature: Feature | undefined, running: number): string {
  const tasks = feature?.tasks ?? []
  const n = (s: string) => tasks.filter(t => t.state === s).length
  const waiting = snap.state === 'waiting_user'
  const items: [string, string, string, boolean][] = [
    ['BACKLOG', String(snap.features.length), `${snap.features.filter(f => f.phase === 'done').length} xong`, false],
    ['TASKS', `${n('done')}/${tasks.length}`, `${n('doing')} đang làm`, false],
    ['CHỜ BẠN', waiting ? '1' : '0', 'yêu cầu PM', waiting],
    ['CHƯA LÀM', String(n('todo')), 'trong kế hoạch', false],
    ['BỊ CHẶN', String(n('blocked')), 'cần xử lý', n('blocked') > 0],
    ['AGENTS', String(running), 'đang chạy', running > 0],
  ]
  const per = W >= 620 ? 6 : 3
  const gap = 8
  const tw = (W - gap * (per - 1)) / per
  const rows = Math.ceil(items.length / per)
  const body = items
    .map(([k, v, sub, hot], i) => {
      const x = (i % per) * (tw + gap)
      const y = Math.floor(i / per) * 62
      return `<rect class="tile" x="${x}" y="${y}" width="${tw}" height="54" rx="8"${hot ? ` style="stroke:${ACCENT}" stroke-width="1.5"` : ''}/>
<text class="s" x="${x + 10}" y="${y + 17}" font-family="${FONT}" font-size="10" font-weight="600" letter-spacing="1">${k}</text>
<text ${hot ? `fill="${ACCENT}"` : 'class="t"'} x="${x + 10}" y="${y + 38}" font-family="${MONO}" font-size="19" font-weight="700">${xml(v)}</text>
<text class="m" x="${x + tw - 10}" y="${y + 38}" text-anchor="end" font-family="${FONT}" font-size="10">${xml(fit(sub, 10, tw - 50))}</text>`
    })
    .join('\n')
  return svg(W, rows * 62 - 8, body)
}

function backlogSvg(W: number, snap: Snap): string {
  const list = snap.features.slice(-8)
  const row = 24
  const H = 36 + Math.max(1, list.length) * row + 6
  const segW = 9
  const body = list
    .map((f, i) => {
      const y = 36 + i * row
      const n = snap.features.length - list.length + i + 1
      const active = f.slug === snap.current
      const stage = Math.max(0, STAGES.findIndex(([k]) => k === f.phase))
      const segs = STAGES.map(([, ], s) => `<rect x="${W - 150 + s * (segW + 2)}" y="${y - 8}" width="${segW}" height="8" rx="2" ${s <= stage ? `fill="${f.phase === 'done' ? DONE : ACCENT}"` : 'class="trk"'}/>`).join('')
      return `${active ? `<rect x="6" y="${y - 16}" width="${W - 12}" height="${row - 2}" rx="6" fill="${ACCENT}" fill-opacity="0.12"/>` : ''}
<text class="m" x="16" y="${y}" font-family="${MONO}" font-size="11">${String(n).padStart(2, '0')}</text>
<text ${f.phase === 'done' ? 'class="s"' : active ? `fill="${ACCENT}"` : 'class="t"'} x="44" y="${y}" font-family="${FONT}" font-size="12" font-weight="${active ? 700 : 500}">${xml(fit(f.slug, 12, W - 44 - 250))}</text>
<text class="m" x="${W - 200}" y="${y}" text-anchor="end" font-family="${FONT}" font-size="10">${f.hasUi === false ? 'no UI' : 'has UI'} · ${xml(f.phase)}</text>${segs}`
    })
    .join('\n')
  return section(W, H, 'Backlog', `${snap.features.length} features`, body || `<text class="m" x="14" y="${y0()}" font-family="${FONT}" font-size="12">Chưa có feature nào</text>`)
}
const y0 = () => 52

function workflowSvg(W: number, snap: Snap, feature: Feature): string {
  const waiting = snap.state === 'waiting_user'
  const stages = STAGES.filter(([k]) => k !== 'ux' || feature.hasUi !== false)
  const at = stages.findIndex(([k]) => k === feature.phase)
  let x = 14
  let y = 40
  const parts: string[] = []
  stages.forEach(([, label], i) => {
    const state = i < at || feature.phase === 'done' ? 'done' : i === at ? (waiting ? 'wait' : 'active') : 'todo'
    const text = (state === 'done' ? '✓ ' : state === 'wait' ? '◆ ' : '') + label
    const w = Math.round(width(text, 12) + 22)
    if (x + w > W - 14) {
      x = 14
      y += 36
    }
    const fill = state === 'active' ? ACCENT : 'none'
    const stroke = state === 'todo' ? 'class="ln"' : `stroke="${state === 'done' ? DONE : ACCENT}"`
    const ink = state === 'active' ? 'class="ink"' : state === 'done' ? `fill="${DONE}"` : state === 'wait' ? `fill="${ACCENT}"` : 'class="m"'
    parts.push(
      `<rect x="${x}" y="${y}" width="${w}" height="26" rx="13" fill="${fill}" ${stroke} stroke-width="1.5"/>
<text ${ink} x="${x + w / 2}" y="${y + 17}" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="${state === 'todo' ? 400 : 700}">${xml(text)}</text>`,
    )
    x += w + 8
  })
  return section(W, y + 26 + 14, 'Workflow', feature.slug, parts.join('\n'))
}

function graphSvg(W: number, feature: Feature | undefined): string {
  const tasks = feature?.tasks ?? []
  const done = tasks.filter(t => t.state === 'done').length
  const note = `${feature?.slug ?? '—'} · XONG ${done}/${tasks.length}`
  if (tasks.length === 0)
    return section(W, 64, 'Task graph', note, `<text class="m" x="14" y="46" font-family="${FONT}" font-size="12">Chưa có tasks.md. Architect tạo sau khi bạn duyệt requirements.</text>`)

  const cols = layers(tasks)
  const gapX = 34
  const gapY = 10
  const ch = 62
  const inner = W - 28
  const minCard = 150
  const fitN = Math.max(1, Math.floor((inner + gapX) / (minCard + gapX)))
  const focus = Math.max(0, cols.findIndex(c => c.some(t => t.state === 'doing' || t.state === 'blocked')))
  const first = Math.min(Math.max(0, focus - Math.floor(fitN / 2)), Math.max(0, cols.length - fitN))
  const shown = cols.slice(first, first + fitN)
  const cw = Math.min(210, Math.floor((inner - gapX * (shown.length - 1)) / shown.length))
  const tallest = Math.max(...shown.map(c => c.length))
  const H = 40 + tallest * (ch + gapY) + 4
  const pos = new Map<string, { x: number; y: number }>()
  shown.forEach((col, ci) => col.forEach((t, ri) => pos.set(t.id, { x: 14 + ci * (cw + gapX), y: 36 + ri * (ch + gapY) })))

  const edges: string[] = []
  for (const t of shown.flat()) {
    const to = pos.get(t.id)
    if (!to) continue
    for (const d of t.deps) {
      const from = pos.get(d)
      if (!from) continue
      const x1 = from.x + cw
      const y1 = from.y + ch / 2
      const x2 = to.x
      const y2 = to.y + ch / 2
      const hot = t.state === 'doing'
      edges.push(
        `<path d="M${x1} ${y1} C${x1 + gapX / 2} ${y1} ${x2 - gapX / 2} ${y2} ${x2} ${y2}" fill="none" ${hot ? `stroke="${ACCENT}"` : 'class="ln"'} stroke-width="1.5"${hot ? ' stroke-dasharray="5 4"' : ''}/>
<circle cx="${x2}" cy="${y2}" r="3" fill="${hot ? ACCENT : '#6a6a66'}"/>`,
      )
    }
  }

  const cards = shown
    .flat()
    .map(t => {
      const p = pos.get(t.id)
      if (!p) return ''
      const c = stateColor(t)
      const dots = [0, 1, 2].map(i => `<circle cx="${p.x + cw - 12 - i * 10}" cy="${p.y + ch - 12}" r="3" ${i < t.attempts ? `fill="${c || '#9a9a96'}"` : 'class="trk"'}/>`).join('')
      return `<rect class="cd" x="${p.x}" y="${p.y}" width="${cw}" height="${ch}" rx="8"${c ? ` style="stroke:${c}"` : ''} stroke-width="${t.state === 'doing' ? 2 : 1}"/>
<text ${c ? `fill="${c}"` : 'class="s"'} x="${p.x + 10}" y="${p.y + 17}" font-family="${MONO}" font-size="11" font-weight="700">${xml(t.id)}</text>
<text ${c ? `fill="${c}"` : 'class="m"'} x="${p.x + cw - 10}" y="${p.y + 17}" text-anchor="end" font-family="${FONT}" font-size="9" font-weight="700" letter-spacing="0.8"${t.state === 'doing' ? ' class="live"' : ''}>${stateWord(t)}</text>
<text class="t" x="${p.x + 10}" y="${p.y + 35}" font-family="${FONT}" font-size="12" font-weight="600">${xml(fit(t.title, 12, cw - 20))}</text>
<text class="m" x="${p.x + 10}" y="${p.y + ch - 9}" font-family="${FONT}" font-size="10">${xml(fit(`${t.owner || '—'}${t.deps.length ? ' ← ' + t.deps.join(' ') : ''}`, 10, cw - 52))}</text>${dots}`
    })
    .join('\n')

  const pager = cols.length > shown.length ? `cột ${first + 1}–${first + shown.length}/${cols.length}` : ''
  return section(W, H, 'Task graph', pager ? `${note} · ${pager}` : note, `${edges.join('\n')}\n${cards}`)
}

function agentsSvg(W: number, live: Live): string {
  const row = 34
  const list = live.agents
  const H = 36 + Math.max(1, list.length) * row + 4
  const body = list.length
    ? list
        .map((a, i) => {
          const y = 36 + i * row
          return `<circle class="live" cx="22" cy="${y + 11}" r="5" fill="${ACCENT}"/>
<text x="38" y="${y + 15}" fill="${ACCENT}" font-family="${FONT}" font-size="13" font-weight="700">${xml(a.type.replace(/^sdlc:/, ''))}<tspan class="s" font-weight="400">  ${xml(fit(a.description, 12, W - 260))}</tspan></text>
<rect x="${W - 98}" y="${y + 2}" width="84" height="20" rx="10" fill="${ACCENT}"/>
<text class="ink" x="${W - 56}" y="${y + 16}" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="700" letter-spacing="0.8">${a.status === 'waiting' ? 'CHỜ' : 'ĐANG CHẠY'}</text>`
        })
        .join('\n')
    : `<text class="m" x="14" y="52" font-family="${FONT}" font-size="12">RẢNH · không có agent đang chạy</text>`
  return section(W, H, 'Agents', `${list.length} đang chạy`, body)
}

function usageSvg(W: number, live: Live): string {
  const rows: { label: string; pct: number; detail: string }[] = []
  if (live.context?.percent !== undefined) {
    const c = live.context
    rows.push({
      label: 'Context window',
      pct: c.percent ?? 0,
      detail: c.tokens ? `${Math.round(c.tokens / 1000)}k / ${Math.round(c.window / 1000)}k` : '',
    })
  }
  for (const l of live.limits)
    rows.push({
      label: l.kind === 'five_hour' ? 'Session · 5 giờ' : l.kind === 'seven_day' ? 'Weekly · 7 ngày' : l.kind,
      pct: l.percentUsed,
      detail: l.resetsAt ? `reset ${l.resetsAt.slice(11, 16)}` : '',
    })
  const row = 40
  const H = 36 + Math.max(1, rows.length) * row + 2
  const bw = W - 28
  const body = rows.length
    ? rows
        .map((r, i) => {
          const y = 36 + i * row
          const pct = Math.max(0, Math.min(100, Math.round(r.pct)))
          return `<text class="s" x="14" y="${y + 8}" font-family="${FONT}" font-size="11">${xml(r.label)}${r.detail ? `<tspan class="m">  ${xml(r.detail)}</tspan>` : ''}</text>
<text ${pct >= 85 ? `fill="${ACCENT}"` : 'class="t"'} x="${W - 14}" y="${y + 8}" text-anchor="end" font-family="${MONO}" font-size="12" font-weight="700">${pct}%</text>
<rect class="trk" x="14" y="${y + 16}" width="${bw}" height="8" rx="4"/><rect x="14" y="${y + 16}" width="${Math.max(pct ? 6 : 0, Math.round((bw * pct) / 100))}" height="8" rx="4" fill="${ACCENT}"/>`
        })
        .join('\n')
    : `<text class="m" x="14" y="52" font-family="${FONT}" font-size="12">Chưa có số liệu cho phiên này</text>`
  return section(W, H, 'Usage & Context', undefined, body)
}

export function DesktopDashboard({ ui, snap, live, columns }: { ui: any; snap: Snap; live: Live; columns: number }) {
  const { Box, Svg } = ui
  const W = Math.max(260, Math.min(900, columns * 8 - 8))
  const feature = snap.features.find(f => f.slug === snap.current) ?? snap.features[snap.features.length - 1]
  const card = (key: string, source: string, alt: string) => <Svg key={key} source={source} alt={alt} width={W} height={Number(/height="(\d+)"/.exec(source)?.[1] ?? 40)} />
  return (
    <Box flexDirection="column" gap={1}>
      {card('head', headerSvg(W, snap), `${snap.project} ${snap.phase} ${snap.state}`)}
      {card('kpi', kpiSvg(W, snap, feature, live.agents.length), 'KPI')}
      {card('backlog', backlogSvg(W, snap), `Backlog: ${snap.features.length} features`)}
      {feature && card('flow', workflowSvg(W, snap, feature), `Workflow ${feature.slug}: ${feature.phase}`)}
      {card('graph', graphSvg(W, feature), 'Task graph')}
      {card('agents', agentsSvg(W, live), `${live.agents.length} agents đang chạy`)}
      {card('usage', usageSvg(W, live), 'Usage & Context')}
    </Box>
  )
}

// The one-row progress band above the prompt.
export function bandSvg(W: number, snap: Snap): string {
  const feature = snap.features.find(f => f.slug === snap.current) ?? snap.features[snap.features.length - 1]
  const tasks = feature?.tasks ?? []
  const done = tasks.filter(t => t.state === 'done').length
  const ratio = tasks.length ? done / tasks.length : 0
  const title = fit(feature?.slug ?? snap.project ?? 'Night Shift', 13, Math.max(60, W * 0.35))
  const bx = Math.round(16 + width(title, 13) + 12)
  const bw = Math.max(60, W - bx - 150)
  const waiting = snap.state === 'waiting_user'
  return svg(
    W,
    22,
    `<circle cx="7" cy="11" r="4" fill="${waiting ? ACCENT : DONE}"${waiting ? ' class="live"' : ''}/>
<text class="t" x="16" y="15" font-family="${FONT}" font-size="13" font-weight="600">${xml(title)}</text>
<rect class="trk" x="${bx}" y="7" width="${bw}" height="8" rx="4"/><rect x="${bx}" y="7" width="${Math.round(bw * ratio)}" height="8" rx="4" fill="${ACCENT}"/>
<text class="s" x="${bx + bw + 10}" y="15" font-family="${FONT}" font-size="11">${xml(snap.phase || '')} · ${done}/${tasks.length}</text>${waiting ? `<text x="${W - 4}" y="15" text-anchor="end" fill="${ACCENT}" font-family="${FONT}" font-size="10" font-weight="700" letter-spacing="0.8">CHỜ BẠN</text>` : ''}`,
  )
}
