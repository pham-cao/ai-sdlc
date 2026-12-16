export type Task = {
  id: string
  title: string
  owner: string
  state: string
  deps: string[]
  attempts: number
}
export type Feature = {
  slug: string
  phase: string
  hasUi: boolean | null
  pr: string
  tasks: Task[]
}
export type Snap = {
  found: boolean
  project: string
  state: string
  waiting: string
  phase: string
  current: string
  features: Feature[]
}

declare module 'claude-code' {
  interface PluginState {
    'night-shift': { snap: Shaped<Snap> }
  }
}
