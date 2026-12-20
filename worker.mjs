import { addPoint, bar, selectHost, displayTarget } from './lib/metrics.mjs'
import { cli, label, localSampler, localUsage, openPanel, pairedHosts, pairedSnapshot } from './lib/sources.mjs'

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
  let timer, discovery, refreshFocus
  let noFocus = false, catalogReady = false
  let peers = [], pinned = null, auto = { kind:'unknown' }, lastScan = 0
  const host = (method, params = {}) => orca.host.call(method, params)
  const visible = () => Date.now() < panelUntil
  const current = t => !stopped && target === t
  const enabled = () => settings.showUsage !== false
  const disabled = { state: 'disabled', rates: null }

  function publish(t) {
    if (!current(t)) return
    const data = {
      label: t.label, source: t.source, metrics: t.metrics, history: t.history,
      at: t.at, usage: enabled() ? (t.source === 'basic' ? t.localUsage : t.usage) : disabled,
      peers: peers.map(p => p.label), fallback: t.fallback === true,
      picked: pinned === 'local' ? 1 : pinned ? peers.findIndex(p => p.id === pinned) + 2 : 0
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
    if (!!t.metrics?.pressureBased !== !!metrics?.pressureBased) t.history = []
    t.metrics = metrics
    t.at = at
    t.history = addPoint(t.history, at, metrics)
    publish(t)
  }

  async function refreshUsage(t, force) {
    if (!enabled() || !visible() || t.readingUsage) return
    const basic = t.source === 'basic'
    if (t.kind !== 'local' && !basic) return
    t.readingUsage = true
    try {
      const result = await io.usage(force)
      if (!current(t) || !enabled() || basic !== (t.source === 'basic')) return
      // Keep this computer's account separate from data returned by a peer.
      if (basic) t.localUsage = result
      else t.usage = result
      publish(t)
    } finally { t.readingUsage = false }
  }

  async function remote(t, force = false) {
    const now = Date.now()
    const withUsage = enabled() && visible() && !t.fallback
    if (t.busy || (!force && now < t.next && !(withUsage && t.needUsage))) return
    t.busy = true
    t.needUsage = false
    try {
      const result = await pairedSnapshot(t.id, withUsage, force, io.call)
      if (!current(t)) return
      t.source = result.source
      if (t.source !== 'basic') t.localUsage = null
      t.usage = result.usage
      t.needUsage = !enabled() ? false : !visible() && !t.fallback && t.source === 'peer'
      t.next = Date.now() + (t.source === 'basic' ? 30000 : visible() ? 6000 : 15000)
      update(t, result.metrics, Date.now())
      if (result.source === 'basic') void refreshUsage(t, force)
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
    if (t) void refreshUsage(t, false)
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
      const rows = context?.workspaceId ? await host('workspace.list').catch(() => null) : null
      h = selectHost(context, rows)
    } catch { h = { kind: 'unknown' } }
    if (stopped || token !== revision) return
    noFocus = context === null
    auto = h
    showTarget()
  }

  function showTarget() {
    if (stopped) return
    // For an idle, standalone Mac there is no paired host to confuse with this computer.
    const h = noFocus && catalogReady && !peers.length && !pinned
      ? {kind:'local'} : displayTarget(auto, peers, pinned)
    const local = label(settings.localLabel, 'Local Mac')
    const paired = peers.find(p => p.id === h.id)?.label || 'Paired Mac'
    const name = { local, paired, ssh: 'SSH', unknown: '—' }[h.kind]
    if (target?.kind === h.kind && target.id === h.id && !!target.fallback === !!h.fallback) {
      target.label = name
      target.fallback = h.fallback === true
      publish(target)
      return
    }
    const t = { ...h, label: name, source: h.kind, metrics: null, history: [], at: null,
      next: 0, busy: false, usage: null, localUsage: null }
    target = t
    publish(t)
    void tick()
  }

  // Re-read the catalog on demand. Only expose display labels and ephemeral
  // menu indices to the panel, and never accept arbitrary CLI input from it.
  async function scan() {
    if (!io.call || discovery || Date.now() - lastScan < 60000) return
    lastScan = Date.now()
    discovery = pairedHosts(io.call)
    try {
      peers = await discovery
      catalogReady = true
      if (pinned && pinned !== 'local' && !peers.some(p => p.id === pinned)) pinned = null
      if (target) showTarget()
    } catch { /* Keep the last verified catalog if the CLI is temporarily unavailable. */ }
    finally { discovery = null }
  }

  async function reread() {
    if (stopped || refreshFocus) return
    const token = revision
    refreshFocus = true
    try {
      const context = await host('workspace.readContext').catch(() => undefined)
      if (!stopped && revision === token) await focus(context)
    } finally { refreshFocus = false }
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
  subscribe(orca.panels.handle('pick', input => {
    const index = input?.index
    if (!Number.isInteger(index) || index < 0 || index > peers.length + 1) return {ok:false}
    pinned = index === 0 ? null : index === 1 ? 'local' : peers[index - 2].id
    panelUntil = Date.now() + 15000
    showTarget()
    if (!pinned) void reread()
    return {ok:true}
  }))
  subscribe(orca.panels.handle('watch', input => {
    panelUntil = Date.now() + 15000
    void scan()
    if (input?.refresh || auto.kind === 'unknown') void reread()
    const t = target
    if (t) {
      publish(t)
      const force = input?.refresh === true && (!t.refreshAt || Date.now() - t.refreshAt >= 15000)
      if (force) t.refreshAt = Date.now()
      if (t.kind === 'paired') void remote(t, force)
      void refreshUsage(t, force)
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
    if (target && !enabled()) target.usage = target.localUsage = null
    if (target) publish(target)
  }
  subscribe(orca.settings.onDidChange(() => { void configure() }))
  subscribe(orca.events.on('workspace.changed', event => { void focus(event.context) }))
  void configure()
  void scan()
  timer = setInterval(() => { void tick() }, 3000)
  const retry = setInterval(() => {
    if (!pinned && auto.kind === 'unknown') { void reread(); void scan() }
  }, 30000)
  return () => {
    stopped = true
    clearInterval(timer)
    clearInterval(retry)
    io.abort()
    for (const sub of subscriptions) sub.dispose()
  }
}
