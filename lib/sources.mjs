import { execFile } from 'node:child_process'
import os from 'node:os'
import { readCodex, systemCodex } from './codex.mjs'
import { cpuCounters, cpuPercent, memoryUsed, swapUsed, basicMetrics, cleanMetrics } from './metrics.mjs'
import { cleanUsage, usageCache } from './usage.mjs'

// No shell, PATH lookup, user-provided commands, or workspace-relative executable.
const CLI = '/Applications/Orca.app/Contents/Resources/bin/orca'
function run(file, args, signal) {
  return new Promise((resolve, reject) => {
    execFile(file, args, {
      cwd: '/', timeout: 10000, maxBuffer: 4 * 1024 * 1024, signal,
      env: { HOME: os.homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LC_ALL: 'C' }
    }, (err, out) => {
      if (err) reject(new Error('command unavailable'))
      else resolve(out)
    })
  })
}

export async function cli(args, signal) {
  const reply = JSON.parse(await run(CLI, [...args, '--json'], signal))
  if (reply?.ok !== true) throw new Error('Orca unavailable')
  return reply.result
}

export function localSampler(signal) {
  let previous = cpuCounters(os.cpus())
  let nextSwap = 0
  let swap = null
  return async function sample() {
    if (process.platform !== 'darwin') throw new Error('macOS required')
    const current = cpuCounters(os.cpus())
    const cpu = cpuPercent(previous, current)
    previous = current
    const total = os.totalmem()
    const vm = await run('/usr/bin/vm_stat', [], signal).catch(() => '')
    if (Date.now() >= nextSwap) {
      nextSwap = Date.now() + 15000
      swap = swapUsed(await run('/usr/sbin/sysctl', ['-n', 'vm.swapusage'], signal).catch(() => ''))
    }
    return cleanMetrics({ cpu, used: memoryUsed(vm, total), total, swap })
  }
}

export function localUsage(signal) {
  return usageCache(async () => {
    const snapshot = await cli(['account', 'list'], signal)
    if (systemCodex(snapshot)) {
      const codex = await readCodex(signal).catch(() => null)
      if (codex) {
        snapshot.rateLimits ??= {}
        snapshot.rateLimits.codex = { ...codex, fromSystemCli: true }
      }
    }
    return snapshot
  })
}

export function label(value, fallback) {
  return typeof value === 'string' && value.trim()
    ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 24) || fallback
    : fallback
}

export async function pairedHosts(call) {
  const list = await call(['environment', 'list'])
  const result = []
  for (const e of list.environments || []) {
    if (typeof e.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,180}$/.test(e.id) ||
        ['local', 'unresolved-owner'].includes(e.id)) continue
    result.push({kind:'paired', id:e.id, label:label(e.name, 'Paired Mac')})
  }
  return result
}

// Only ask for local statistics on the selected paired machine. No log transport,
// SSH shell, shared files, or fallback to the viewing computer's account.
export async function pairedSnapshot(id, includeUsage, force, call) {
  const args = ['--environment', id]
  const req = ['plugin', 'dev', 'request', 'local.usage-monitor', 'sample',
    '--data', JSON.stringify({ includeUsage, force }), '--timeout-ms', '8000', ...args]
  const reply = await call(req).catch(() => null)
  const data = reply?.result
  if (data?.version === 1 && data.metrics) {
    const usage = data.usage
    const state = ['disabled', 'ready', 'missing', 'error'].includes(usage?.state)
      ? usage.state : 'missing'
    return {
      source: 'peer', metrics: cleanMetrics(data.metrics),
      usage: includeUsage ? { state, rates: cleanUsage(usage?.rates) } : null
    }
  }
  const snapshot = await call(['diagnostics', 'memory', ...args])
  if (!snapshot?.host) throw new Error('no remote host sample')
  return { source: 'basic', metrics: basicMetrics(snapshot.host), usage: null }
}

export async function openPanel(call) {
  const { plugins } = await call(['plugin', 'list'])
  const matches = plugins.filter(p => p.pluginKey?.endsWith('.usage-monitor') &&
    p.name === 'Usage Monitor' && ['running', 'idle'].includes(p.status))
  if (matches.length !== 1) throw new Error('ambiguous install')
  await call(['plugin', 'open', matches[0].pluginKey, '--panel', 'monitor'])
}
