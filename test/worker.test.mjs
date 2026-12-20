import test from 'node:test'
import assert from 'node:assert/strict'
import { start } from '../worker.mjs'
import { bar } from '../lib/metrics.mjs'

const flush = () => new Promise(resolve => setImmediate(resolve))
const local = {cpu:15, total:1000, used:520, swap:0}
const server = {cpu:42, total:500, used:400, swap:5}
const accounts = {state:'ready',rates:{codex:{weekly:{usedPercent:7}},claude:null}}

async function mount(t, settings, collect = async () => ({metrics:server})) {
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
    usage:async force=>{assert.equal(typeof force, 'boolean'); return accounts},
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
