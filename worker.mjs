import { addPoint, bar, selectHost } from './lib/metrics.mjs'
import { cli, label, localSampler, localUsage, openPanel, pairedLabel, pairedSnapshot } from './lib/sources.mjs'

let dispose

export default function activate(orca) {
  dispose?.()
  const abort = new AbortController()
  const call = args => cli(args, abort.signal)
  dispose = start(orca, {
    call, sample: localSampler(abort.signal), usage: localUsage(abort.signal),
    abort: () => abort.abort()
  })
}

export function deactivate() {
  dispose?.()
  dispose = undefined
}

export function start(orca, io) {
  let stopped = false, revision = 0, target = null
  let settings = { servePeer: false, showUsage: false }
  let here = null, sampledAt = 0, sampling = false, panelUntil = 0
  let timer
  const host = (method, params = {}) => orca.host.call(method, params)
  const visible = () => Date.now() < panelUntil
  const current = t => !stopped && target === t
  const enabled = () => settings.showUsage !== false
  const disabled = { state: 'disabled', rates: null }

  function publish(t) {
    if (!current(t)) return
    const data = {
      label: t.label, source: t.source, metrics: t.metrics, history: t.history,
      at: t.at, usage: enabled() ? t.usage : disabled
    }
    if (visible()) orca.panels.post('view', data)
    const item = bar(data)
    const signature = JSON.stringify(item)
    if (signature !== t.bar) {
      t.bar = signature
      void host('statusBar.update', item).catch(() => { t.bar = null })
    }
  }

  function update(t, metrics, at) {
    if (!current(t)) return
    t.metrics = metrics
    t.at = at
    t.history = addPoint(t.history, at, metrics)
    publish(t)
  }

  async function refreshUsage(t, force) {
    if (!enabled() || !visible() || t.busy || t.kind !== 'local') return
    t.busy = true
    try {
      t.usage = await io.usage(force)
      publish(t)
    } finally { t.busy = false }
  }

  async function remote(t, force = false) {
    const now = Date.now()
    const withUsage = enabled() && visible()
    if (t.busy || (!force && now < t.next && !(withUsage && t.needUsage))) return
    t.busy = true
    t.needUsage = false
    try {
      const result = await pairedSnapshot(t.id, withUsage, force, io.call)
      if (!current(t)) return
      t.source = result.source
      t.usage = result.usage
      t.needUsage = !withUsage && t.source === 'peer'
      t.next = Date.now() + (t.source === 'basic' ? 30000 : visible() ? 6000 : 15000)
      update(t, result.metrics, Date.now())
    } catch {
      t.source = 'offline'
      t.usage = null
      t.next = Date.now() + 30000
      update(t, null, Date.now())
    } finally { t.busy = false }
  }

  async function tick() {
    if (stopped) return
    const t = target
    if (t?.kind === 'paired') void remote(t)
    if (t?.kind === 'local') void refreshUsage(t, false)
    if (sampling || (t?.kind !== 'local' && !settings.servePeer)) return
    sampling = true
    try {
      here = await io.sample().catch(() => null)
      sampledAt = Date.now()
      if (t?.kind === 'local' && current(t)) {
        t.source = here ? 'local' : 'offline'
        update(t, here, sampledAt)
      }
    } finally { sampling = false }
  }

  // A reply for the previously selected workspace must not paint over the new one.
  async function focus(context) {
    const token = ++revision
    let h
    try {
      const rows = context?.workspaceId ? await host('workspace.list') : null
      h = selectHost(context, rows)
    } catch { h = { kind: 'unknown' } }
    if (stopped || token !== revision) return
    const local = label(settings.localLabel, 'Local Mac')
    if (target?.kind === h.kind && target.id === h.id && h.kind !== 'unknown') {
      if (h.kind === 'local') target.label = local
      publish(target)
      return
    }
    const name = { local, paired: 'Paired Mac', ssh: 'SSH', unknown: '—' }[h.kind]
    const t = { ...h, label: name, source: h.kind, metrics: null, history: [], at: null,
      next: 0, busy: false, usage: null }
    target = t
    publish(t)
    if (h.kind === 'paired') {
      void pairedLabel(h.id, io.call).then(name => { t.label = name; publish(t) }).catch(() => {})
    }
    void tick()
  }

  const subscriptions = []
  function subscribe(sub) { if (sub?.dispose) subscriptions.push(sub) }
  subscribe(orca.panels.handle('sample', async input => {
    // This endpoint always describes THIS computer, never the workspace it is viewing.
    if (!settings.servePeer || !here || Date.now() - sampledAt > 12000) return null
    const usage = input?.includeUsage === true && enabled() ? await io.usage(input.force === true) : disabled
    if (stopped || !settings.servePeer) return null
    return { version: 1, metrics: here, usage: enabled() ? usage : disabled }
  }))
  subscribe(orca.panels.handle('watch', input => {
    panelUntil = Date.now() + 15000
    const t = target
    if (t) {
      publish(t)
      const force = input?.refresh === true && (!t.refreshAt || Date.now() - t.refreshAt >= 15000)
      if (force) t.refreshAt = Date.now()
      if (t.kind === 'paired') void remote(t, force)
      if (t.kind === 'local') void refreshUsage(t, force)
    }
    // Panel data only goes through post(), not a CLI development request.
    return { ok: true }
  }))
  subscribe(orca.commands.register('monitor.open', async () => {
    try { await openPanel(io.call) }
    catch { return 'Open Usage Monitor from the right sidebar.' }
  }))

  let settingsVersion = 0
  async function configure() {
    const version = ++settingsVersion
    const result = await host('settings.get').catch(() => null)
    if (stopped || version !== settingsVersion) return
    settings = result?.settings ?? { servePeer: false, showUsage: false }
    const token = revision
    const context = await host('workspace.readContext').catch(() => undefined)
    if (stopped || token !== revision || version !== settingsVersion) return
    await focus(context)
    if (target?.kind === 'paired') target.needUsage = true
    if (target && !enabled()) target.usage = null
    if (target) publish(target)
  }
  subscribe(orca.settings.onDidChange(() => { void configure() }))
  subscribe(orca.events.on('workspace.changed', event => { void focus(event.context) }))
  void configure()
  timer = setInterval(() => { void tick() }, 3000)
  return () => {
    stopped = true
    clearInterval(timer)
    io.abort()
    for (const sub of subscriptions) sub.dispose()
  }
}
