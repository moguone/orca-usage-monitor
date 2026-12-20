export const MiB = 1024 ** 2
const bytes = x => Number.isSafeInteger(x) && x >= 0 ? x : null
const percent = x => Number.isFinite(x) && x >= 0 && x <= 100 ? x : null

export function cpuCounters(cpus) {
  if (!cpus?.length) return null
  let idle = 0, total = 0
  for (const { times: t } of cpus) {
    idle += t.idle
    total += t.user + t.nice + t.sys + t.idle + t.irq
  }
  return { idle, total, cores: cpus.length }
}

export function cpuPercent(a, b) {
  if (!a || !b || a.cores !== b.cores || b.total <= a.total) return null
  return percent(100 * (1 - (b.idle - a.idle) / (b.total - a.total)))
}

export function memoryUsed(output, capacity) {
  const size = Number(output.match(/page size of (\d+) bytes/)?.[1])
  const rows = new Map([...output.matchAll(/^([^:\n]+):\s+(\d+)\./gm)].map(m => [m[1], Number(m[2])]))
  // Approximate app + wired + compressed memory. Exclude file cache and purgeable pages.
  const used = size * (rows.get('Anonymous pages') + rows.get('Pages wired down')
    + rows.get('Pages occupied by compressor') - rows.get('Pages purgeable'))
  return used <= capacity ? bytes(used) : null
}

export function swapUsed(output) {
  const match = output.match(/\bused\s*=\s*(\d+(?:\.\d+)?)\s*([KMGT])/i)
  return match ? bytes(Math.round(Number(match[1]) * 1024 ** ('KMGT'.indexOf(match[2].toUpperCase()) + 1))) : null
}

export function cleanMetrics(m) {
  const total = bytes(m?.total) || null
  const used = bytes(m?.used)
  return {
    cpu: percent(m?.cpu), total, used: total && used <= total ? used : null,
    swap: bytes(m?.swap),
    load: Number.isFinite(m?.load) && m.load >= 0 ? m.load : null
  }
}

export function basicMetrics(host) {
  const m = cleanMetrics({ used: host?.usedMemory, total: host?.totalMemory, load: host?.loadAverage1m })
  // memory_pressure reports system-wide available capacity. It is not the same
  // as free physical pages. Show the reported headroom, never an inferred GiB count.
  if (host?.availableMemorySource === 'memory-pressure') m.pressureBased = true
  return m
}

export const memoryPercent = m => m?.total && m.used !== null ? 100 * m.used / m.total : null

export function selectHost(context, list) {
  if (!context?.workspaceId) return { kind: 'unknown' }
  // Orca v1.4.315 qualifies wt2 identities with the execution host. The same
  // checkout path can exist on two Macs, so a path alone cannot disambiguate it.
  const match = /^identity:wt2:([^:]+):[^:]+$/.exec(context.workspaceId)
  const rows = list?.workspaces?.filter(w => w.id === context.workspaceId) ?? []
  let hostId
  if (match) {
    try { hostId = decodeURIComponent(match[1]) } catch { return {kind:'unknown'} }
  } else if (rows.length === 1) hostId = rows[0].hostId
  if (hostId === 'local') return { kind: 'local' }
  if (hostId?.startsWith('runtime:')) {
    try {
      const id = decodeURIComponent(hostId.slice(8))
      if (/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,180}$/.test(id) &&
          !['local', 'unresolved-owner'].includes(id)) return { kind: 'paired', id }
    } catch { /* Invalid host IDs must never select this Mac. */ }
  }
  return { kind: hostId?.startsWith('ssh:') ? 'ssh' : 'unknown' }
}

export function displayTarget(auto, peers, pin) {
  if (pin === 'local') return {kind:'local'}
  if (pin) return peers.find(p => p.id === pin) || {kind:'unknown'}
  if (auto.kind !== 'unknown') return auto
  // An unqualified, missing focus never proves the active workspace is local.
  // Preview exactly one known pair with an explicit warning and allow override.
  if (peers.length === 1) return {...peers[0], fallback:true}
  return auto
}

export function bar(data) {
  const m = data.metrics
  const pct = value => value == null ? '—' : Math.round(value) + '%'
  const cpu = m?.load != null ? 'Load ' + m.load.toFixed(2) : 'CPU ' + pct(m?.cpu)
  const ram = memoryPercent(m)
  const memory = m?.pressureBased ? 'Est. avail ' + pct(ram == null ? null : 100 - ram) : 'RAM ' + pct(ram)
  const name = (data.fallback ? '? ' : '') + data.label
  const text = data.source === 'unknown' ? 'Usage Monitor · —' : name + '  ' + cpu + '  ' + memory
  const tone = !m || ram >= 90 || m.cpu >= 90 ? 'warning' : 'neutral'
  return { id: 'metrics', text, tone, tooltip: text + ' · Usage Monitor' }
}

export function addPoint(history, at, metrics) {
  const next = history.filter(p => p.at > at - 60000 && p.at < at)
  const usage = memoryPercent(metrics)
  next.push({ at, cpu: metrics?.cpu ?? null,
    memory: metrics?.pressureBased && usage != null ? 100 - usage : usage })
  return next.slice(-32)
}
