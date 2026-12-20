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

const memoryPercent = m => m?.total && m.used != null ? 100 * m.used / m.total : null
const pct = value => value == null ? '—' : Math.round(value) + '%'

export function bar({ label, metrics }) {
  const cpu = metrics?.cpu
  const ram = memoryPercent(metrics)
  const text = label + '  CPU ' + pct(cpu) + '  RAM ' + pct(ram)
  const tone = !metrics || ram >= 90 || cpu >= 90 ? 'warning' : 'neutral'
  return { id: 'metrics', text, tone, tooltip: text + ' · Usage Monitor' }
}

export function addPoint(history, at, metrics) {
  const next = history.filter(p => p.at > at - 60000 && p.at < at)
  next.push({ at, cpu: metrics?.cpu ?? null, memory: memoryPercent(metrics) })
  return next.slice(-32)
}
