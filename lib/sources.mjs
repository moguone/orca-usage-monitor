import { execFile } from 'node:child_process'
import { statfs } from 'node:fs/promises'
import os from 'node:os'
import { readCodex, systemCodex } from './codex.mjs'
import { cpuCounters, cpuPercent, memoryUsed, swapUsed, macPressure, diskSpace } from './metrics.mjs'
import { usageCache } from './usage.mjs'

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

async function localDisk() {
  const { bavail, blocks, bsize } = await statfs('/System/Volumes/Data').catch(() => statfs('/'))
  return diskSpace(bavail, blocks, bsize)
}

export function localSampler(signal) {
  let previous = cpuCounters(os.cpus())
  let nextDisk = 0
  let disk = null
  return async function sample() {
    if (process.platform !== 'darwin') throw new Error('macOS required')
    const current = cpuCounters(os.cpus())
    const cpu = cpuPercent(previous, current)
    previous = current
    const total = os.totalmem()
    const [vm, stats] = await Promise.all([
      run('/usr/bin/vm_stat', [], signal).catch(() => ''),
      run('/usr/sbin/sysctl', ['-in', 'vm.swapusage', 'kern.memorystatus_vm_pressure_level'], signal).catch(() => '')
    ])
    if (Date.now() >= nextDisk) {
      nextDisk = Date.now() + 30000
      disk = await localDisk().catch(() => null)
    }
    const pressure = macPressure(stats.match(/^\d+$/m)?.[0])
    return { cpu, used: memoryUsed(vm, total), total, swap: swapUsed(stats), pressure, disk }
  }
}

export function localUsage({ accounts = cli, fallback = readCodex } = {}) {
  return usageCache(async signal => {
    const snapshot = await accounts(['account', 'list'], signal)
    if (!signal.aborted && systemCodex(snapshot)) {
      const codex = await fallback(signal).catch(() => null)
      if (!signal.aborted && codex) {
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

export async function openPanel(call) {
  const { plugins } = await call(['plugin', 'list'])
  const matches = plugins.filter(p => p.pluginKey?.endsWith('.usage-monitor') &&
    p.name === 'Usage Monitor' && ['running', 'idle'].includes(p.status))
  if (matches.length !== 1) throw new Error('ambiguous install')
  await call(['plugin', 'open', matches[0].pluginKey, '--panel', 'monitor'])
}
