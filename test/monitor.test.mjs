import test from 'node:test'
import assert from 'node:assert/strict'
import { addPoint, bar, basicMetrics, cpuCounters, cpuPercent, memoryUsed, swapUsed, selectHost, MiB } from '../lib/metrics.mjs'
import { cleanUsage, extractUsage, usageCache } from '../lib/usage.mjs'
import { pairedSnapshot, openPanel } from '../lib/sources.mjs'
import { start } from '../worker.mjs'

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
const metrics = {cpu:30, total:1000, used:510, swap:0, load:null}
const flush = () => new Promise(resolve => setImmediate(resolve))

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
  const read = usageCache(async () => {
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

test('no guess when workspace ownership cannot be resolved', () => {
  const host = hostId => selectHost({workspaceId:'w'}, {workspaces:[{id:'w',hostId}]})
  assert.deepEqual(host('runtime:xyz%3A1'),{kind:'paired',id:'xyz:1'})
  assert.equal(host('ssh:box').kind,'ssh')
  for (const id of [null,'runtime:local','runtime:--help','runtime:%xx','runtime:unresolved-owner']) {
    assert.equal(host(id).kind,'unknown')
  }
  assert.equal(host('local').kind,'local')
  assert.equal(selectHost(undefined).kind,'unknown')
})

test('basic fallback reports load, never a CPU percentage or local quota', async () => {
  let calls = 0
  const result = await pairedSnapshot('other',true,false, async args => {
    assert.ok(args.includes('other'))
    if (++calls===1) throw new Error('no sharing')
    return {host:{totalMemory:100,usedMemory:0,loadAverage1m:3.25}}
  })
  assert.equal(result.source,'basic')
  assert.equal(result.usage,null)
  assert.equal(result.metrics.cpu,null)
  assert.equal(bar({...result,label:'Remote'}).text,'Remote  Load 3.25  RAM 0%')
  assert.equal(basicMetrics(null).used,null)
})

test('paired worker response is filtered again', async () => {
  const result = await pairedSnapshot('other',true,false, async () => ({
    result:{version:1, metrics:{...metrics,extra:'omit'},usage:{state:'ready',rates:snapshot.rateLimits}}
  }))
  assert.equal(result.source,'peer')
  assert.equal(result.usage.rates.codex.extraUsage.balance,4321.5)
  assert.ok(!JSON.stringify(result).includes('omit'))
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

test('switch during in-flight request clears old readings and sharing defaults off', async t => {
  let change, release
  const handlers = {}
  const frames = []
  const api = {
    host:{async call(name) {
      if(name==='settings.get') return {settings:{showUsage:true}}
      if(name==='workspace.readContext') return {workspaceId:'a'}
      if(name==='workspace.list') return {workspaces:[{id:'a',hostId:'local'},{id:'b',hostId:'ssh:remote'}]}
    }},
    settings:{onDidChange(){}}, commands:{register(){}},
    events:{on(_,fn){change=fn}},
    panels:{handle(name,fn){handlers[name]=fn},post(_,data){frames.push(data)}}
  }
  const io = {sample:async()=>metrics, usage:()=>new Promise(resolve=>{release=resolve}), abort(){}}
  const dispose = start(api,io)
  t.after(dispose)
  await flush()
  assert.equal(await handlers.sample({includeUsage:true}),null)
  assert.deepEqual(handlers.watch({}),{ok:true})
  assert.equal(frames.at(-1).metrics.cpu,30)
  change({context:{workspaceId:'b'}})
  await flush()
  release({state:'ready',rates:extractUsage(snapshot)})
  await flush()
  assert.equal(frames.at(-1).source,'ssh')
  assert.equal(frames.at(-1).metrics,null)
  assert.equal(frames.at(-1).usage,null)
})

test('peer sharing is opt-in, independently respects usage opt-out, and never proxies another host', async t => {
  const handlers = {}
  let configure
  let settings = {servePeer:true, showUsage:false}
  let reads = 0
  const api = {
    host:{async call(name){
      if(name==='settings.get') return { settings }
      if(name==='workspace.readContext') return {workspaceId:'other'}
      if(name==='workspace.list') return {workspaces:[{id:'other',hostId:'ssh:remote'}]}
    }},
    settings:{onDidChange(fn){configure=fn}}, commands:{register(){}}, events:{on(){}},
    panels:{handle(name,fn){handlers[name]=fn},post(){}}
  }
  const io = {sample:async()=>metrics, usage:async()=>{
    reads++
    return {state:'ready',rates:extractUsage(snapshot)}
  },abort(){}}
  t.after(start(api,io))
  await flush()
  assert.equal((await handlers.sample({includeUsage:true})).usage.state,'disabled')
  assert.equal(reads,0)
  settings = {servePeer:true, showUsage:true}
  configure()
  await flush()
  assert.equal((await handlers.sample({})).metrics.cpu,30)
  assert.equal(reads,0)
  assert.equal((await handlers.sample({includeUsage:true})).usage.rates.codex.extraUsage.balance,4321.5)
  settings = {servePeer:false, showUsage:true}
  configure()
  await flush()
  assert.equal(await handlers.sample({includeUsage:true}),null)
})
