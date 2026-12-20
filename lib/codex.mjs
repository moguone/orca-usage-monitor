import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { cleanUsage } from './usage.mjs'

const timestamp = v => Number.isFinite(v) && v > 0 ? (v < 1e12 ? v * 1000 : v) : null
const amount = v => typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) ? Number(v) : v

export function parseCodex(result, now = Date.now()) {
  const legacy = result?.rateLimits
  const bucket = result?.rateLimitsByLimitId?.codex ??
    (legacy?.limitId == null || legacy.limitId === 'codex' ? legacy : null)
  const list = [bucket?.primary, bucket?.secondary]
  function period(minutes) {
    const found = list.find(w => w?.windowDurationMins === minutes)
    return found ? {usedPercent: found.usedPercent, resetsAt: timestamp(found.resetsAt)} : null
  }
  const credits = bucket?.credits
  const reset = result?.rateLimitResetCredits
  const available = Array.isArray(reset?.credits)
    ? reset.credits.filter(c => c?.status === 'available') : []
  const dates = available.map(c => timestamp(c.expiresAt)).filter(t => t > now)
  const codex = {
    status:'ok', updatedAt:now, session:period(300), weekly:period(10080),
    extraUsage: credits?.unlimited || credits?.hasCredits === true ? {
      unit:'credits', balance:amount(credits.balance), unlimited:credits.unlimited
    } : null,
    rateLimitResetCredits: reset ? {
      availableCount:reset.availableCount ?? (available.length || null),
      nextExpiresAt:dates.length ? Math.min(...dates) : null
    } : null
  }
  return cleanUsage({codex}).codex
}

// A system CLI cannot represent one of Orca's isolated managed accounts.
export function systemCodex(snapshot) {
  const account = snapshot?.codex
  if (!account || account.activeAccountId !== null || account.activeAccountIdsByRuntime?.host != null) return false
  const limits = snapshot?.rateLimits
  if (limits?.codexTarget?.runtime === 'wsl') return false
  return !limits?.codex || limits.codex.status === 'unavailable'
}

export function readCodex(signal) {
  const home = homedir()
  const bin = ['/opt/homebrew/bin/codex', '/usr/local/bin/codex',
    join(home,'.local/bin/codex'), join(home,'.local/share/mise/shims/codex')].find(p => existsSync(p))
  if (!bin || signal?.aborted) return Promise.resolve(null)
  return new Promise(resolve => {
    const child = spawn(bin, ['app-server'], {
      cwd:'/', env:{HOME:home, PATH:dirname(bin)+':/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'},
      stdio:['pipe','pipe','ignore'], detached:true
    })
    let done = false, buffer = '', total = 0, initialized = false
    const timeout = setTimeout(fail, 15000)
    function stop(value) {
      if (done) return
      done = true
      clearTimeout(timeout)
      signal?.removeEventListener('abort', fail)
      child.stdin.end()
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        // A CLI launcher can have its own native child. Target only our detached group.
        try { process.kill(-child.pid,'SIGTERM') } catch { child.kill() }
      }
      resolve(value)
    }
    function fail() { stop(null) }
    function send(msg) { child.stdin.write(JSON.stringify(msg)+'\n') }
    signal?.addEventListener('abort', fail, {once:true})
    child.on('error',fail)
    child.stdin.on('error',fail)
    child.stdout.on('error',fail)
    child.on('close',fail)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data',chunk=>{
      total += chunk.length
      if (total > 1024*1024) return fail()
      buffer += chunk
      while (!done && buffer.includes('\n')) {
        const split = buffer.indexOf('\n')
        const line = buffer.slice(0,split)
        buffer = buffer.slice(split+1)
        let msg
        try { msg = JSON.parse(line) } catch { return fail() }
        if (!msg || msg.method || (msg.id!==1 && msg.id!==2)) continue
        if (msg.error) return fail()
        if (!initialized && msg.id===1) {
          initialized=true
          send({method:'initialized'})
          send({method:'account/rateLimits/read',id:2})
        } else if (initialized && msg.id===2) stop(parseCodex(msg.result))
      }
    })
    send({id:1,method:'initialize',params:{clientInfo:{name:'orca_usage_monitor',title:'Usage Monitor',version:'0.1.2'}}})
  })
}
