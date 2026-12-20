import test from 'node:test'
import assert from 'node:assert/strict'
import { addPoint, diskSpace, macPressure, cpuCounters, cpuPercent, memoryUsed, swapUsed, MiB } from '../lib/metrics.mjs'
import { cleanUsage, extractUsage, usageCache } from '../lib/usage.mjs'
import { openPanel } from '../lib/sources.mjs'

const weekly = { usedPercent: 0, windowMinutes: 10080, resetsAt: 1700000000000 }
const codex = {
  status:'ok', updatedAt: 1600000000000, weekly,
  extraUsage: { unit:'credits', balance:4321.5, unlimited:false },
  rateLimitResetCredits: { availableCount:1, nextExpiresAt:1699900000000, credits:[{internal:'omit'}] },
  usageMetadata: { account: { email:'omit' } }, error:'omit'
}
const claude = {
  status:'ok', weekly, fableWeekly:{ usedPercent:0, resetsAt:null },
  extraUsage: { unit:'currency', currencyCode:'USD', enabled:false, spent:0, spendLimit:75 }
}
const snapshot = { rateLimits:{ codex, claude }, irrelevant:'omit' }
const metrics = {cpu:30, total:1000, used:510, swap:0}

test('usage preserves zero, missing windows, credits, expiry, Fable and disabled overage', () => {
  const data = extractUsage(snapshot)
  assert.equal(data.codex.weekly.usedPercent, 0)
  assert.equal(data.codex.session, null)
  assert.equal(data.codex.extraUsage.balance, 4321.5)
  assert.deepEqual(data.codex.rateLimitResetCredits, {availableCount:1, nextExpiresAt:1699900000000})
  assert.equal(data.claude.fableWeekly.usedPercent,0)
  assert.equal(data.claude.extraUsage.spent,0)
  assert.equal(data.claude.extraUsage.enabled,false)
  assert.equal(data.claude.extraUsage.spendLimit,75)
  assert.ok(!JSON.stringify(data).includes('omit'))
  assert.deepEqual(cleanUsage(data), data)
})

test('invalid, stale and unlimited readings stay distinct', () => {
  assert.equal(cleanUsage({codex:{status:'ok', session:{usedPercent:101}}}).codex, null)
  assert.equal(cleanUsage({codex:{...codex,status:'error'}}).codex.status, 'stale')
  const p = cleanUsage({codex:{...codex,extraUsage:{unit:'credits',unlimited:true},rateLimitResetCredits:{availableCount:0,nextExpiresAt:100}}}).codex
  assert.equal(p.extraUsage.unlimited,true)
  assert.deepEqual(p.rateLimitResetCredits,{availableCount:0,nextExpiresAt:null})
  assert.equal(cleanUsage({codex:{...codex,extraUsage:{unit:'credits', balance:null}}}).codex.extraUsage,null)
})

test('a previous account reading is suppressed during a switch', () => {
  assert.equal(extractUsage({codex:{activeAccountId:'b'},rateLimits:{codex:{
    ...codex,usageMetadata:{readingAccount:{runtime:'host',accountId:'a'}}
  }}}).codex,null)
})

test('usage reads coalesce, respect cooldown and do not surface a failed CLI payload', async () => {
  let n = 0, now = 1000
  const { get: read } = usageCache(async () => {
    if (++n === 3) throw new Error('omit')
    return snapshot
  }, () => now)
  const [first, second] = await Promise.all([read(),read(true)])
  assert.deepEqual(first,second)
  assert.equal(first.state,'ready')
  now += 10000
  await read(true)
  assert.equal(n,1)
  now += 5001
  await read(true)
  assert.equal(n,2)
  now += 300001
  assert.deepEqual(await read(),{state:'error',rates:null})
})

test('macOS CPU deltas and VM counters support different page sizes', () => {
  const one = (user,idle) => cpuCounters([{times:{user,idle,sys:0,nice:0,irq:0}}])
  assert.equal(cpuPercent(one(10,20),one(35,95)),25)
  assert.equal(cpuPercent(one(5,5),one(5,5)),null)
  for (const bytes of [4096,16384]) {
    const rows = ['(page size of '+bytes+' bytes)','Anonymous pages:  34.', 'Pages purgeable:  3.',
      'Pages wired down:  5.', 'Pages occupied by compressor: 4.']
    assert.equal(memoryUsed(rows.join('\n'),MiB),40*bytes)
  }
  assert.equal(memoryUsed('',MiB),null)
  assert.equal(swapUsed('total = 2.00G used = 0.25G free = 1.75G'),256*MiB)
  assert.equal(swapUsed('used = 0.00M'),0)
  assert.equal(swapUsed('unavailable'),null)
})

test('history expires after one minute and retains a bounded number of samples', () => {
  let points = []
  for(let i=0;i<50;i++) points=addPoint(points,i*3000,metrics)
  assert.equal(points.length,20)
  assert.equal(points[0].memory,51)
  assert.equal(addPoint(points,300000,null).length,1)
})

test('opens the installed publisher key and refuses ambiguous copies', async () => {
  const row = {pluginKey:'someone.usage-monitor',name:'Usage Monitor',status:'running'}
  let opened
  await openPanel(async args => args[1]==='list'?{plugins:[row]}:(opened=args))
  assert.deepEqual(opened,['plugin','open',row.pluginKey,'--panel','monitor'])
  await assert.rejects(openPanel(async () => ({plugins:[row,row]})))
})

test('Darwin reports memory pressure as a dispatch flag', () => {
  assert.deepEqual(macPressure('1\n'),{level:'normal'})
  assert.deepEqual(macPressure('2'),{level:'warning'})
  assert.deepEqual(macPressure('4'),{level:'critical'})
  for (const value of [undefined,'','0','3','12','error']) assert.equal(macPressure(value),null)
})

test('disk usage distinguishes empty, full, unavailable and invalid disks', () => {
  assert.deepEqual(diskSpace(100, 100, 4096), {used:0, total:409600})
  assert.deepEqual(diskSpace(0, 100, 4096), {used:409600, total:409600})
  assert.deepEqual(diskSpace(75, 100, 4096), {used:102400, total:409600})
  for (const args of [[0,0,1024],[2,1,1024],[0,1,-1],[undefined,40,4096],[-2,100,4096],[1,2**50,4096]]) {
    assert.equal(diskSpace(...args),null)
  }
})

test('clearing a scheduled read before dispatch prevents any CLI call', async () => {
  let calls = 0
  const cache = usageCache(async () => { calls++; return snapshot })
  const old = cache.get()
  cache.clear()
  assert.equal(await old, null)
  assert.equal(calls,0)
  assert.equal((await cache.get()).state,'ready')
  cache.clear()
  await cache.get()
  assert.equal(calls,2)
})

test('a late error cannot evict a new in-flight read or start an extra check', async () => {
  const requests = []
  const cache = usageCache(signal => new Promise((resolve,reject) => requests.push({signal,resolve,reject})))
  const first = cache.get()
  await Promise.resolve()
  cache.clear()
  const second = cache.get()
  await Promise.resolve()
  requests[0].reject(new Error('cancelled'))
  assert.equal(await first,null)
  assert.equal(requests[0].signal.aborted,true)
  const joined = cache.get(true)
  await Promise.resolve()
  assert.equal(requests.length,2)
  requests[1].resolve(snapshot)
  const result = await second
  assert.equal(result.state,'ready')
  assert.equal(await joined,result)
  assert.equal(await cache.get(),result)
})
