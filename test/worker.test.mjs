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
  let changed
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
    local:()=>async()=>local,
    remote:(alias,signal)=>{calls.push({alias,signal});return collect(alias,signal)},
    usage:async force=>{assert.equal(typeof force, 'boolean'); return accounts},
    abort(){}
  }
  const stop = start(api,io)
  t.after(stop)
  await flush()
  requests.watch({})
  await flush()
  return {frames, requests, calls, bars, changed, stop, last:()=>frames.at(-1)}
}

test('starts on this Mac even with saved aliases, no workspace or sharing handlers', async t => {
  const {calls, requests, last} = await mount(t,{sshHosts:'desk, lab',servePeer:true})
  assert.deepEqual(Object.keys(requests).sort(),['pick','watch'])
  assert.equal(last().metrics,local)
  assert.deepEqual(last().aliases,['desk','lab'])
  assert.equal(calls.length,0)
  assert.equal(requests.pick({alias:'unlisted'}).ok,false)
  assert.equal(requests.pick({alias:'-oProxyCommand=bad'}).ok,false)
  assert.equal(requests.pick({}).ok,false)
  assert.equal(calls.length,0)
})

test('switching only changes machine readings, starts a new history and stops the previous probe', async t => {
  const {requests,calls,last} = await mount(t,{sshHosts:'desk,lab'})
  assert.equal(requests.pick({alias:'desk'}).ok,true)
  assert.equal(last().metrics,null)
  assert.equal(last().usage,accounts)
  await flush()
  assert.equal(last().metrics,server)
  assert.equal(last().history.length,1)
  assert.equal(bar({label:'desk',metrics:last().metrics}).text,'desk  CPU 42%  RAM 80%')
  requests.pick({alias:''})
  await flush()
  assert.ok(calls[0].signal.aborted)
  assert.equal(last().metrics,local)
  assert.equal(last().usage,accounts)
})

test('abandoned samples cannot paint over a new selection', async t => {
  let finish
  const {requests,last} = await mount(t,{sshHosts:'desk'},()=>new Promise(r=>{finish=r}))
  requests.pick({alias:'desk'})
  requests.pick({alias:''})
  finish({metrics:server})
  await flush()
  assert.equal(last().alias,'')
  assert.equal(last().metrics,local)
})

test('a failed connection clears values, keeps accounts, and retries only on explicit refresh', async t => {
  const {requests,last,calls} = await mount(t,{sshHosts:'desk'},async()=>({error:'auth'}))
  requests.pick({alias:'desk'})
  await flush()
  assert.equal(last().metrics,null)
  assert.equal(last().error,'auth')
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
  assert.equal(last().alias,'')
  assert.equal(last().metrics,local)
  assert.equal(last().usage.state,'disabled')
  assert.ok(calls[0].signal.aborted)
})
