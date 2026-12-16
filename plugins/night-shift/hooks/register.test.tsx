import { expect, test } from 'claude-code/testing'

const STATUS = `project: rooms
state: waiting_user
waiting_for: Approve the design
current_feature: booking
features:
  - {slug: login, phase: done, pr: "1"}
  - slug: booking
    phase: build
    has_ui: true
    tasks:
      - id: T1
        title: Schema
        owner: be
        depends_on: []
        state: done
      - id: T2
        title: Booking API
        owner: be
        depends_on: [T1]
        state: doing
`

const PANE = {
  plugin: 'night-shift',
  component: 'Pane',
  requestId: 'night-shift',
  props: { title: 'Night Shift', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

test('the pane shows the feature, its tasks, running agents and usage', async ($, on) => {
  on('command.register', () => ({ value: { command: 'night-shift' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.read', (_, e) => {
    if (String(e.path).endsWith('status.yaml')) return { value: STATUS }
    throw new Error('ENOENT')
  })
  on('agent.list', () => ({ value: [{ id: 'a1', type: 'sdlc:be', description: 'T2 API', status: 'running' }] as never }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200000, percent: 41 }, rateLimits: [{ kind: 'five_hour', percentUsed: 12 }] },
  }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  for (const text of [/rooms/, /Approve the design/, /Booking API/, /Schema/, /ĐANG CHẠY/, /Context window/, /Session/, /TASK GRAPH/]) {
    expect(await ui.find({ type: 'Text', text }), String(text)).toBeTruthy()
  }
  await ui.unmount()
})
