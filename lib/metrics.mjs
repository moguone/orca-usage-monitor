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

// kern.memorystatus_vm_pressure_level exports dispatch flags, not the internal VM enum.
export function macPressure(raw) {
  const level = new Map([['1', 'normal'], ['2', 'warning'], ['4', 'critical']]).get(raw?.trim())
  return level ? { level } : null
}

export function diskSpace(availableBlocks, totalBlocks, blockSize) {
  if (![availableBlocks, totalBlocks, blockSize].every(Number.isSafeInteger) ||
      availableBlocks < 0 || totalBlocks <= 0 || blockSize <= 0 || availableBlocks > totalBlocks) return null
  const total = bytes(totalBlocks * blockSize)
  // Use the same available-to-user basis for statfs (local) and df (SSH).
  return total ? { used: total - availableBlocks * blockSize, total } : null
}

const memoryPercent = m => m?.total && m.used != null ? 100 * m.used / m.total : null
const pct = value => value == null ? '—' : Math.round(value) + '%'

function summary(name, metrics, display) {
  const cpu = display.showCpu === false ? '' : ' CPU ' + pct(metrics?.cpu)
  const ram = display.showMemory === false ? '' : ' RAM ' + pct(memoryPercent(metrics))
  return name + cpu + ram
}

function shortName(name) {
  // Orca limits the whole item to 64 UTF-16 code units.
  return name.length <= 10 ? name : name.slice(0,9).replace(/[\uD800-\uDBFF]$/, '') + '…'
}

export function bar({ localLabel, local, remote, display = {} }) {
  const visible = display.showCpu !== false || display.showMemory !== false
  let text = summary(localLabel, local.metrics, display)
  let tooltip = text
  if (remote) {
    const suffix = remote.error ? ' —' : summary('', remote.metrics, display)
    text = summary(shortName(localLabel), local.metrics, display) + ' · SSH ' + shortName(remote.alias) + suffix
    tooltip += ' · SSH ' + remote.alias + suffix
  }
  const warning = [local, remote].some(t => t &&
    (t.error || (display.showCpu !== false && t.metrics?.cpu >= 90) ||
      (display.showMemory !== false && memoryPercent(t.metrics) >= 90)))
  return { id: 'metrics', text, visible, tone: warning ? 'warning' : 'neutral', tooltip: tooltip + ' · Usage Monitor' }
}

export function addPoint(history, at, metrics) {
  const next = history.filter(p => p.at > at - 60000 && p.at < at)
  next.push({ at, cpu: metrics?.cpu ?? null, memory: memoryPercent(metrics) })
  return next.slice(-32)
}
