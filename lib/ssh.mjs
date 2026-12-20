import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { memoryUsed, swapUsed, macPressure, diskSpace } from './metrics.mjs'

// Only a destination name can vary. OpenSSH handles HostName, User, Port and keys.
export function validAlias(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value)
}

export function parseAliases(input) {
  if (input == null || input === '') return []
  if (typeof input !== 'string' || input.length > 512) return null
  const names = [...new Set(input.split(',').map(s => s.trim()))]
  return names.length <= 12 && names.every(validAlias) ? names : null
}

export function sshArgs(alias) {
  if (!validAlias(alias)) throw new Error('Invalid SSH alias')
  return [
    '-T', '-a', '-x', '-S', 'none',
    '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', 'UpdateHostKeys=no', '-o', 'ClearAllForwardings=yes',
    '-o', 'PermitLocalCommand=no', '-o', 'ConnectTimeout=5',
    '-o', 'ConnectionAttempts=1', '--', alias, '/bin/sh -s'
  ]
}

// A fixed, read-only script sent via stdin. No command or config comes from a workspace.
export const probe = [
  'export LC_ALL=C PATH=/usr/bin:/bin:/usr/sbin:/sbin',
  'disk=/',
  'case "$(uname -s)" in',
  'Darwin)',
  '  echo "UM1 Darwin"',
  '  /usr/bin/top -l 2 -s 1 -n 0 -F -R | grep "^CPU usage:" | tail -1',
  '  /usr/sbin/sysctl -n hw.memsize | sed "s/^/RAM /"',
  '  /usr/bin/vm_stat | grep -E "^(Mach Virtual|Anonymous pages:|Pages (wired down|occupied by compressor|purgeable):)"',
  '  /usr/sbin/sysctl -n vm.swapusage',
  '  /usr/sbin/sysctl -in kern.memorystatus_vm_pressure_level | sed "s/^/PRESSURE /"',
  '  if test -d /System/Volumes/Data; then disk=/System/Volumes/Data; fi',
  '  ;;',
  'Linux)',
  '  echo "UM1 Linux"',
  '  head -1 /proc/stat',
  '  sleep 1',
  '  head -1 /proc/stat',
  '  grep -E "^(MemTotal|MemAvailable|SwapTotal|SwapFree):" /proc/meminfo',
  '  if test -r /proc/pressure/memory; then grep "^some " /proc/pressure/memory; fi',
  '  ;;',
  '*) echo "UM1 unsupported" ;;',
  'esac',
  `df -Pk "$disk" | awk 'NR == 2 && NF >= 6 {print "DISK", $(NF-2), $(NF-4)}'`,
  'echo "UM1 end"',
  ''
].join('\n')

function linuxCpu(lines) {
  const ticks = [...lines.matchAll(/^cpu\s+([\d ]+)$/gm)].map(m =>
    m[1].trim().split(/ +/).slice(0, 8).map(Number))
  if (ticks.length !== 2 || ticks[0].length < 4 || ticks[0].length !== ticks[1].length) return null
  const delta = ticks[1].map((v, i) => v - ticks[0][i])
  const sum = delta.reduce((a, b) => a + b, 0)
  return sum > 0 ? 100 * (1 - (delta[3] + (delta[4] ?? 0)) / sum) : null
}

export function parseProbe(text) {
  const match = /^UM1 (Darwin|Linux|unsupported)\n([\s\S]*?)^UM1 end$/m.exec(text)
  if (!match) return {error:'format'}
  const [, os, body] = match
  if (os === 'unsupported') return {error:'unsupported'}
  let cpu, total, used, swap
  if (os === 'Darwin') {
    cpu = 100 - Number(/^CPU usage:.*?([\d.]+)% idle/m.exec(body)?.[1])
    total = Number(/^RAM (\d+)$/m.exec(body)?.[1])
    used = memoryUsed(body, total)
    swap = swapUsed(body)
  } else {
    const mem = Object.fromEntries([...body.matchAll(/^(\w+):\s+(\d+) kB$/gm)].map(m => [m[1], Number(m[2])*1024]))
    cpu = linuxCpu(body)
    total = mem.MemTotal
    used = total - mem.MemAvailable
    swap = mem.SwapTotal - mem.SwapFree
  }
  if (!Number.isFinite(cpu) || cpu < 0 || cpu > 100 || !Number.isSafeInteger(total) ||
      total <= 0 || !Number.isSafeInteger(used) || used < 0 || used > total) return {error:'format'}
  const blocks = /^DISK (\d+) (\d+)$/m.exec(body)
  const disk = blocks ? diskSpace(Number(blocks[1]), Number(blocks[2]), 1024) : null
  let pressure = null
  if (os === 'Darwin') {
    pressure = macPressure(/^PRESSURE (\d+)$/m.exec(body)?.[1])
  } else {
    // Linux reports stall time rather than macOS pressure levels.
    const some10 = Number(/^some avg10=(\d+(?:\.\d+)?)(?: |$)/m.exec(body)?.[1])
    if (some10 >= 0 && some10 <= 100) pressure = { some10 }
  }
  return {metrics:{cpu, total, used, swap:Number.isSafeInteger(swap) && swap >= 0 ? swap : null, pressure, disk}}
}

export function sampleSsh(alias, signal) {
  const args = sshArgs(alias)
  const env = { HOME: homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LC_ALL:'C' }
  if (process.env.SSH_AUTH_SOCK) env.SSH_AUTH_SOCK = process.env.SSH_AUTH_SOCK
  return new Promise(resolve => {
    const child = execFile('/usr/bin/ssh', args, {
      cwd: '/', env, signal, timeout: 12000, maxBuffer: 32768
    }, (error, out, stderr) => {
      if (!error) return resolve(parseProbe(out))
      // Never return raw SSH output, which may include account names and local paths.
      const code = /Host key verification failed|HOST IDENTIFICATION HAS CHANGED/.test(stderr) ? 'key'
        : /Permission denied/.test(stderr) ? 'auth' : 'connect'
      resolve({error:code})
    })
    child.stdin?.on('error', () => {}).end(probe)
  })
}
