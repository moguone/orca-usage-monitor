import { addPoint, bar } from './lib/metrics.mjs'
import { cli, label, localSampler, localUsage, openPanel } from './lib/sources.mjs'
import { parseAliases, sampleSsh } from './lib/ssh.mjs'

let dispose

export default function activate(orca) {
  dispose?.()
  const abort = new AbortController()
  dispose = start(orca, {
    call: args => cli(args, abort.signal),
    local: () => localSampler(abort.signal),
    remote: sampleSsh,
    usage: localUsage(),
    abort: () => abort.abort()
  })
}

export function deactivate() {
  dispose?.()
  dispose = undefined
}

export function start(orca, io) {
  let stopped = false, enabled = false, panelUntil = 0, revision = 0
  let lastBar, usage = null, aliases = [], localLabel = 'Local Mac'
  let display = {}
  const local = { alias: '', read: io.local(), history: [], metrics: null, at: null, error: null }
  let remote = null
  const active = t => !stopped && (t === local || t === remote)
  const snapshot = ({ metrics, history, at, error }) => ({ metrics, history, at, error })
  const visible = () => Date.now() < panelUntil

  function publish() {
    if (stopped) return
    const data = {
      aliases, localLabel, usage, display, local: snapshot(local),
      remote: remote ? { alias: remote.alias, ...snapshot(remote) } : null
    }
    if (visible()) orca.panels.post('view', data)
    const item = bar(data)
    if (item.tooltip === lastBar?.tooltip && item.tone === lastBar.tone && item.visible === lastBar.visible) return
    lastBar = item
    void orca.host.call('statusBar.update', item).catch(() => { lastBar = null })
  }

  async function sample(t) {
    if (!active(t) || t.busy) return
    t.busy = true
    clearTimeout(t.timer)
    try {
      const result = t.alias ? await io.remote(t.alias, t.abort.signal) : { metrics: await t.read() }
      t.metrics = result.metrics ?? null
      t.error = result.error ?? null
    } catch {
      t.metrics = null
      t.error = t.alias ? 'connect' : 'local'
    }
    t.busy = false
    if (!active(t)) return
    t.at = Date.now()
    t.history = addPoint(t.history, t.at, t.metrics)
    publish()
    // Do not keep trying a failed SSH login. Refresh explicitly to retry.
    if (t.alias && t.error) return
    const period = t.alias ? (visible() ? 10000 : 30000) : 3000
    t.timer = setTimeout(() => { void sample(t) }, period)
  }

  // Only the optional SSH sampler is replaced. Keep the local CPU baseline,
  // history and timer even if the remote request is slow or fails.
  function select(alias) {
    if (stopped || (alias !== '' && !aliases.includes(alias))) return false
    if (alias === (remote?.alias ?? '')) return true
    remote?.abort.abort()
    clearTimeout(remote?.timer)
    remote = alias ? {
      alias, abort: new AbortController(), history: [], metrics: null, at: null, error: null
    } : null
    publish()
    if (remote) void sample(remote)
    return true
  }

  // Account collection always runs on this Mac. It receives no target information.
  async function refreshUsage(force = false) {
    if (!enabled || stopped || !visible()) return
    const version = revision
    const result = await io.usage.get(force).catch(() => ({ state: 'error', rates: null }))
    if (!result || stopped || version !== revision || result === usage) return
    usage = result
    publish()
  }

  function disableUsage() {
    enabled = false
    usage = { state: 'disabled', rates: null }
    display = { ...display, showUsage: false }
    io.usage.clear()
  }

  async function configure(change) {
    const version = ++revision
    // The event only identifies a key. Close the old session immediately,
    // even when a fast off/on pair races the settings read below.
    if (change?.key === 'showUsage' && enabled) {
      disableUsage()
      publish()
    }
    const result = await orca.host.call('settings.get', {}).catch(() => null)
    if (stopped || version !== revision) return
    const settings = result?.settings
    aliases = parseAliases(settings?.sshHosts) ?? []
    localLabel = label(settings?.localLabel, 'Local Mac')
    if (!settings || settings.showUsage === false) {
      if (enabled || usage?.state !== 'disabled') disableUsage()
    } else {
      enabled = true
      if (usage?.state === 'disabled') usage = null
    }
    display = {
      showCpu: settings?.showCpu !== false, showMemory: settings?.showMemory !== false,
      showSwap: settings?.showSwap !== false, showPressure: settings?.showPressure !== false,
      showDisk: settings?.showDisk !== false, showUsage: enabled
    }
    if (remote && !aliases.includes(remote.alias)) select('')
    publish()
    void refreshUsage()
  }

  const subscriptions = [
    orca.settings.onDidChange(configure),
    orca.panels.handle('pick', input => ({ok: select(input?.alias)})),
    orca.panels.handle('watch', input => {
      const opening = !visible()
      panelUntil = Date.now() + 15000
      publish()
      if (input?.refresh) void sample(local)
      if (remote && (input?.refresh || (opening && !remote.error && Date.now() - remote.at > 10000))) {
        void sample(remote)
      }
      void refreshUsage(input?.refresh === true)
      return { ok: true }
    }),
    orca.commands.register('monitor.open', async () => {
      try { await openPanel(io.call) }
      catch { return 'Open Usage Monitor from the right sidebar.' }
    })
  ]
  void sample(local)
  void configure()
  return () => {
    stopped = true
    clearTimeout(local.timer)
    clearTimeout(remote?.timer)
    remote?.abort.abort()
    disableUsage()
    io.abort()
    for (const sub of subscriptions) sub?.dispose?.()
  }
}
