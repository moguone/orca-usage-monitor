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
    usage: localUsage(abort.signal),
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
  let target = null
  const visible = () => Date.now() < panelUntil

  function publish() {
    if (stopped || !target) return
    const { alias, metrics, at, history, error } = target
    const data = { alias, aliases, localLabel, metrics, at, history, error, usage }
    if (visible()) orca.panels.post('view', data)
    const item = bar({ label: label(alias, localLabel), metrics })
    if (item.text === lastBar?.text && item.tone === lastBar.tone) return
    lastBar = item
    void orca.host.call('statusBar.update', item).catch(() => { lastBar = null })
  }

  async function sample(t) {
    if (stopped || t !== target || t.busy) return
    t.busy = true
    clearTimeout(t.timer)
    try {
      const result = t.alias ? await io.remote(t.alias, t.abort.signal) : { metrics: await t.local() }
      t.metrics = result.metrics ?? null
      t.error = result.error ?? null
    } catch {
      t.metrics = null
      t.error = t.alias ? 'connect' : 'local'
    }
    t.busy = false
    if (stopped || t !== target) return
    t.at = Date.now()
    t.history = addPoint(t.history, t.at, t.metrics)
    publish()
    // Do not keep trying a failed SSH login. Refresh explicitly to retry.
    if (t.alias && t.error) return
    const period = t.alias ? (visible() ? 10000 : 30000) : 3000
    t.timer = setTimeout(() => { void sample(t) }, period)
  }

  function select(alias) {
    if (stopped || (alias !== '' && !aliases.includes(alias))) return false
    if (alias === target?.alias) return true
    target?.abort.abort()
    clearTimeout(target?.timer)
    target = {
      alias, abort: new AbortController(), local: alias ? null : io.local(),
      history: [], metrics: null, at: null, error: null
    }
    publish()
    void sample(target)
    return true
  }

  // Account collection always runs on this Mac. It receives no target information.
  async function refreshUsage(force = false) {
    if (!enabled || stopped || !visible()) return
    const version = revision
    const result = await io.usage(force).catch(() => ({ state: 'error', rates: null }))
    if (stopped || version !== revision || result === usage) return
    usage = result
    publish()
  }

  async function configure() {
    const version = ++revision
    const result = await orca.host.call('settings.get', {}).catch(() => null)
    if (stopped || version !== revision) return
    const settings = result?.settings
    aliases = parseAliases(settings?.sshHosts) ?? []
    localLabel = label(settings?.localLabel, 'Local Mac')
    enabled = !!settings && settings.showUsage !== false
    if (!enabled) usage = { state: 'disabled', rates: null }
    else if (usage?.state === 'disabled') usage = null
    if (target?.alias && !aliases.includes(target.alias)) select('')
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
      if (input?.refresh || (opening && target?.alias && !target.error && Date.now() - target.at > 10000)) {
        void sample(target)
      }
      void refreshUsage(input?.refresh === true)
      return { ok: true }
    }),
    orca.commands.register('monitor.open', async () => {
      try { await openPanel(io.call) }
      catch { return 'Open Usage Monitor from the right sidebar.' }
    })
  ]
  select('')
  void configure()
  return () => {
    stopped = true
    clearTimeout(target?.timer)
    target?.abort.abort()
    io.abort()
    for (const sub of subscriptions) sub?.dispose?.()
  }
}
