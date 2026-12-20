import test from 'node:test'
import assert from 'node:assert/strict'
import { start } from '../worker.mjs'
import { bar } from '../lib/metrics.mjs'
import { localUsage } from '../lib/sources.mjs'

const flush = () => new Promise(resolve => setImmediate(resolve))
const local = {cpu:15, total:1000, used:520, swap:0}
const server = {cpu:42, total:500, used:400, swap:5}
const accounts = {state:'ready',rates:{codex:{weekly:{usedPercent:7}},claude:null}}

async function mount(t, settings, collect = async () => ({metrics:server}), usage = null) {
  const frames = [], requests = {}, calls = [], bars = []
  let changed, localReads = 0
  const api = {
    host: {async call(name, data) {
      if (name === 'settings.get') return {settings}
      if (name === 'statusBar.update') return bars.push(data)
      throw new Error('unexpected host request')
    }},
    settings:{onDidChange(fn){changed=fn}},
    commands:{register(){}},
    panels:{handle(name,fn){requests[name]=fn},post(_,data){frames.push(data)}}
  }
  const io = {
    local:()=>async()=>{localReads++;return local},
    remote:(alias,signal)=>{calls.push({alias,signal});return collect(alias,signal)},
    usage:usage ?? {get:async force=>{assert.equal(typeof force, 'boolean'); return accounts}, clear(){}},
    abort(){}
  }
  const stop = start(api,io)
  t.after(stop)
  await flush()
  requests.watch({})
  await flush()
  return {frames, requests, calls, bars, changed, stop, last:()=>frames.at(-1), localReads:()=>localReads}
}

test('starts on this Mac even with saved aliases, no workspace or sharing handlers', async t => {
  const {calls, requests, last} = await mount(t,{sshHosts:'desk, lab',servePeer:true})
  assert.deepEqual(Object.keys(requests).sort(),['pick','watch'])
  assert.equal(last().local.metrics,local)
  assert.deepEqual(last().aliases,['desk','lab'])
  assert.equal(calls.length,0)
  assert.equal(requests.pick({alias:'unlisted'}).ok,false)
  assert.equal(requests.pick({alias:'-oProxyCommand=bad'}).ok,false)
  assert.equal(requests.pick({}).ok,false)
  assert.equal(calls.length,0)
})

test('selecting SSH keeps local readings, history and accounts in the panel and status bar', async t => {
  const {requests,calls,last,bars} = await mount(t,{sshHosts:'desk,lab'})
  const history = last().local.history
  assert.equal(bars.at(-1).text,'Local Mac CPU 15% RAM 52%')
  assert.equal(requests.pick({alias:'desk'}).ok,true)
  assert.equal(last().remote.metrics,null)
  assert.equal(last().local.metrics,local)
  assert.equal(last().usage,accounts)
  await flush()
  assert.equal(last().remote.metrics,server)
  assert.equal(last().remote.history.length,1)
  assert.equal(last().local.history,history)
  assert.equal(bars.at(-1).text,'Local Mac CPU 15% RAM 52% · SSH desk CPU 42% RAM 80%')
  requests.pick({alias:''})
  await flush()
  assert.ok(calls[0].signal.aborted)
  assert.equal(last().remote,null)
  assert.equal(last().local.history,history)
  assert.equal(bars.at(-1).text,'Local Mac CPU 15% RAM 52%')
  assert.equal(last().local.metrics,local)
  assert.equal(last().usage,accounts)
})

test('abandoned samples cannot paint over a new selection', async t => {
  let finish
  const {requests,last} = await mount(t,{sshHosts:'desk'},()=>new Promise(r=>{finish=r}))
  requests.pick({alias:'desk'})
  requests.pick({alias:''})
  finish({metrics:server})
  await flush()
  assert.equal(last().remote,null)
  assert.equal(last().local.metrics,local)
})

test('a failed connection clears values, keeps accounts, and retries only on explicit refresh', async t => {
  const {requests,last,calls} = await mount(t,{sshHosts:'desk'},async()=>({error:'auth'}))
  requests.pick({alias:'desk'})
  await flush()
  assert.equal(last().remote.metrics,null)
  assert.equal(last().local.metrics,local)
  assert.equal(last().remote.error,'auth')
  assert.equal(last().usage,accounts)
  requests.watch({})
  assert.equal(calls.length,1)
  requests.watch({refresh:true})
  await flush()
  assert.equal(calls.length,2)
})

test('removing an alias aborts its SSH request and disabling usage clears account values', async t => {
  const settings = {sshHosts:'desk',showUsage:true}
  const {requests,last,calls,changed} = await mount(t,settings)
  requests.pick({alias:'desk'})
  await flush()
  settings.sshHosts=''
  settings.showUsage=false
  await changed()
  await flush()
  assert.equal(last().remote,null)
  assert.equal(last().local.metrics,local)
  assert.equal(last().usage.state,'disabled')
  assert.ok(calls[0].signal.aborted)
})

test('local sampling continues independently of a pending or cancelled SSH request', async t => {
  const replies = []
  const {requests, last, calls, localReads, bars} = await mount(t,
    {sshHosts:'desk,lab'}, () => new Promise(resolve => replies.push(resolve)))
  const initial = localReads()
  requests.pick({alias:'desk'})
  requests.watch({refresh:true})
  await flush()
  assert.equal(localReads(),initial+1)
  assert.equal(calls.length,1)
  assert.equal(last().local.metrics,local)
  assert.equal(last().remote.metrics,null)
  const history = last().local.history
  requests.pick({alias:'lab'})
  assert.ok(calls[0].signal.aborted)
  replies[1]({metrics:server})
  replies[0]({error:'connect'})
  await flush()
  assert.equal(last().remote.alias,'lab')
  assert.equal(last().remote.metrics,server)
  assert.equal(last().local.history,history)
  assert.equal(bars.at(-1).text,'Local Mac CPU 15% RAM 52% · SSH lab CPU 42% RAM 80%')
})

test('status bar bounds long labels, includes both readings and warns for either machine', () => {
  const max = {...local,cpu:100,used:1000}
  const data = {localLabel:'L'.repeat(24),local:{metrics:max},remote:{alias:'r'.repeat(128),metrics:max}}
  const item = bar(data)
  assert.ok(item.text.length<=64)
  assert.ok(item.tooltip.length<=256)
  assert.ok(item.tooltip.includes(data.remote.alias))
  assert.equal(item.text.match(/CPU 100% RAM 100%/g).length,2)
  assert.equal(bar({...data,local:{metrics:local}}).tone,'warning')
  assert.equal(bar({...data,remote:{alias:'desk',metrics:server}}).tone,'warning')
  data.remote = {alias:'desk',error:'auth',metrics:null}
  assert.equal(bar({...data,local:{metrics:local}}).tone,'warning')
})

test('visibility preferences load, update in place and keep the SSH target and history', async t => {
  const settings = {sshHosts:'desk',showPressure:false,showDisk:false}
  const {requests, calls, bars, last, changed} = await mount(t,settings)
  assert.deepEqual(last().display, {showCpu:true,showMemory:true,showSwap:true,
    showPressure:false,showDisk:false,showUsage:true})
  requests.pick({alias:'desk'})
  await flush()
  const history = last().local.history
  Object.assign(settings,{showMemory:false,showDisk:true,showPressure:true,showSwap:false})
  await changed()
  assert.equal(last().display.showDisk,true)
  assert.equal(last().display.showPressure,true)
  assert.equal(last().display.showSwap,false)
  assert.equal(bars.at(-1).text,'Local Mac CPU 15% · SSH desk CPU 42%')
  settings.showCpu=false
  await changed()
  assert.equal(bars.at(-1).visible,false)
  settings.showMemory=true
  await changed()
  assert.equal(bars.at(-1).visible,true)
  assert.equal(bars.at(-1).text,'Local Mac RAM 52% · SSH desk RAM 80%')
  assert.equal(last().local.history,history)
  assert.equal(last().remote.alias,'desk')
  assert.equal(calls.length,1)
  assert.equal(calls[0].signal.aborted,false)
})

test('hidden bar metrics cannot trigger an unrelated warning', () => {
  const high = {cpu:95,total:100,used:42}
  const data = {localLabel:'Local',local:{metrics:high},display:{showCpu:false}}
  assert.equal(bar(data).tone,'neutral')
  assert.equal(bar(data).text,'Local RAM 42%')
  assert.ok(!bar(data).tooltip.includes('CPU'))
  data.display = {showMemory:false}
  assert.equal(bar(data).tone,'warning')
})

test('turning off usage aborts an in-flight CLI read immediately without affecting SSH', async t => {
  const settings = {sshHosts:'desk', showUsage:true}
  let finish, signal, fallbacks = 0
  const reader = localUsage({
    accounts: (_args, s) => new Promise(resolve => { signal = s; finish = resolve }),
    fallback: async () => { fallbacks++; return null }
  })
  const { requests, changed, calls, last } = await mount(t, settings, undefined, reader)
  requests.pick({alias:'desk'})
  await flush()
  settings.showUsage = false
  const change = changed({key:'showUsage'})
  assert.equal(signal.aborted, true)
  assert.equal(last().usage.state, 'disabled')
  finish({codex:{activeAccountId:null}})
  await change
  await flush()
  assert.equal(fallbacks, 0)
  assert.equal(last().usage.rates, null)
  assert.equal(last().local.metrics, local)
  assert.equal(last().remote.metrics, server)
  assert.equal(calls[0].signal.aborted, false)
})

test('a rapid off/on cycle cannot reuse a late fallback or restore stale balances', async t => {
  const settings = {showUsage:true}
  const pending = []
  const reader = localUsage({
    accounts: async () => ({codex:{activeAccountId:null}}),
    fallback: signal => new Promise(resolve => pending.push({signal, resolve}))
  })
  const { changed, last, frames, requests } = await mount(t, settings, undefined, reader)
  const mark = frames.length
  settings.showUsage = false
  const off = changed({key:'showUsage'})
  settings.showUsage = true
  await Promise.all([off,changed({key:'showUsage'})])
  await flush()
  assert.equal(pending.length, 2)
  assert.equal(pending[0].signal.aborted,true)
  assert.equal(pending[1].signal.aborted,false)
  const reading = amount => ({status:'ok', extraUsage:{unit:'credits',balance:amount}})
  pending[1].resolve(reading(12))
  await flush()
  pending[0].resolve(reading(98))
  await flush()
  requests.watch({})
  await flush()
  assert.equal(pending.length,2)
  assert.equal(last().usage.rates.codex.extraUsage.balance,12)
  assert.ok(!frames.slice(mark).some(frame => frame.usage?.rates?.codex?.extraUsage?.balance === 98))
})

test('disabling usage drops a warm cache and worker exit aborts a new check', async t => {
  const settings = {showUsage:true}
  let reads = 0, signal
  const reader = localUsage({
    accounts: async (_args, s) => {
      reads++
      if (reads === 1) return {rateLimits:{codex:{status:'ok',weekly:{usedPercent:4}}}}
      signal = s
      return new Promise(resolve => s.addEventListener('abort', () => resolve({}), {once:true}))
    }
  })
  const { changed, last, requests, stop, frames } = await mount(t,settings,undefined,reader)
  assert.equal(last().usage.rates.codex.weekly.usedPercent,4)
  await changed({key:'showSwap'})
  assert.equal(reads,1)
  settings.showUsage = false
  await changed({key:'showUsage'})
  requests.watch({refresh:true})
  await flush()
  assert.equal(reads,1)
  assert.equal(last().usage.state,'disabled')
  settings.showUsage = true
  await changed({key:'showUsage'})
  await flush()
  assert.equal(reads,2)
  assert.equal(last().usage,null)
  const count = frames.length
  stop()
  assert.equal(signal.aborted,true)
  await flush()
  assert.equal(frames.length,count)
})

test('quiet heartbeats avoid renders and a newly opened panel still gets a snapshot', async t => {
  const { requests, frames, bars, localReads } = await mount(t,{showUsage:true})
  const baseline = {frames:frames.length, bars:bars.length, reads:localReads()}
  requests.watch({})
  await flush()
  assert.equal(frames.length,baseline.frames)
  requests.watch({snapshot:true})
  await flush()
  assert.equal(frames.length,baseline.frames + 1)
  assert.equal(frames.at(-1).usage,accounts)
  assert.equal(bars.length,baseline.bars)
  assert.equal(localReads(),baseline.reads)
})

test('background sampling backs off and reopening restores both live schedules', async t => {
  t.mock.timers.enable({apis:['Date','setTimeout'], now:100000})
  const {requests, localReads, calls, frames} = await mount(t,{sshHosts:'desk'})
  const step = async ms => { t.mock.timers.tick(ms); await flush() }
  requests.pick({alias:'desk'})
  await flush()
  const initial = localReads()
  for(let i=0; i<4; i++) await step(3000)
  assert.equal(localReads(),initial+4)
  assert.equal(calls.length,2)
  const rendered = frames.length
  // With no further heartbeat, the lease ends at 15 s.
  await step(3000)
  await step(7000)
  assert.equal(calls.length,3)
  await step(7999)
  assert.equal(localReads(),initial+5)
  assert.equal(frames.length,rendered)
  await step(1)
  assert.equal(localReads(),initial+6)
  await step(5000)
  assert.equal(calls.length,3)
  requests.watch({snapshot:true})
  await flush()
  assert.equal(localReads(),initial+7)
  assert.equal(calls.length,4)
  assert.ok(frames.length>rendered)
  await step(3000)
  assert.equal(localReads(),initial+8)
  assert.equal(calls.length,4)
  await step(7000)
  assert.equal(calls.length,5)
})

test('opening a panel shortly after a hidden sample keeps the 3-second deadline', async t => {
  t.mock.timers.enable({apis:['Date','setTimeout'], now:100000})
  const {requests, localReads} = await mount(t,{})
  t.mock.timers.tick(15000)
  await flush()
  const n = localReads()
  t.mock.timers.tick(1000)
  requests.watch({snapshot:true})
  await flush()
  assert.equal(localReads(),n)
  t.mock.timers.tick(2000)
  await flush()
  assert.equal(localReads(),n+1)
})
