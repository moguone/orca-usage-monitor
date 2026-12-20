import test from 'node:test'
import assert from 'node:assert/strict'
import { selectHost, displayTarget, bar } from '../lib/metrics.mjs'
import { pairedHosts } from '../lib/sources.mjs'
import { start } from '../worker.mjs'

const local = {kind:'local'}
const other = {kind:'paired', id:'box', label:'Desk'}
const unknown = {kind:'unknown'}
const flush = () => new Promise(resolve => setImmediate(resolve))

test('a missing context and duplicate paths do not imply local ownership', () => {
  assert.deepEqual(selectHost(null),unknown)
  const ctx = {workspaceId:'checkout'}
  assert.deepEqual(selectHost(ctx,{workspaces:[{id:'checkout',hostId:'local'},
    {id:'checkout',hostId:'runtime:box'}]}),unknown)
  assert.deepEqual(displayTarget(unknown,[],null),unknown)
  assert.deepEqual(displayTarget(unknown,[other,{...other,id:'second'}],null),unknown)
  const candidate = displayTarget(unknown,[other],null)
  assert.equal(candidate.fallback,true)
  assert.match(bar(candidate).text,/^\? Desk/)
  assert.deepEqual(displayTarget(local,[other],null),local)
  assert.deepEqual(displayTarget(unknown,[other],'box'),other)
})

test('host-qualified workspace IDs survive missing rows and encoded environment IDs', () => {
  const context = {workspaceId:'identity:wt2:runtime%3Abox%253A1:main'}
  assert.deepEqual(selectHost(context,null),{kind:'paired',id:'box:1'})
  assert.deepEqual(selectHost({workspaceId:'identity:wt2:local:main'}),local)
  assert.deepEqual(selectHost({workspaceId:'identity:wt2:bad%3:main'}),unknown)
})

test('the picker only offers the verified catalog and never retains raw rows', async () => {
  const result = await pairedHosts(async () => ({environments:[
    {id:'box',name:'Desk',extra:'omit'},{id:'--flag'},{id:'local'},{id:'not a host'}
  ]}))
  assert.deepEqual(result,[other])
})

test('a lost focus previews one host without reading accounts, and the picker is reversible',async t => {
  let focus, usageReads = 0
  const frames = [], handlers = {}
  const api = {
    host:{async call(name) {
      if(name==='workspace.readContext') return null
      if(name==='settings.get') return {settings:{showUsage:true}}
    }},
    settings:{onDidChange(){}}, commands:{register(){}},
    events:{on(_,fn){focus=fn}},
    panels:{handle(name,fn){handlers[name]=fn},post(_,data){frames.push(data)}}
  }
  const io = {
    sample:async()=>({cpu:10,total:50,used:30,swap:0,load:null}),
    usage:async()=>{usageReads++;return {state:'missing',rates:null}},
    async call(args){
      if(args[0]==='environment') return {environments:[{id:'box',name:'Desk'}]}
      if(args[0]==='plugin') return null
      if(args[0]==='diagnostics') return {host:{totalMemory:90,usedMemory:20,loadAverage1m:1.8}}
      throw new Error('unexpected call')
    },abort(){}
  }
  t.after(start(api,io))
  await flush()
  handlers.watch({})
  await flush()
  assert.equal(frames.at(-1).source,'basic')
  assert.equal(frames.at(-1).label,'Desk')
  assert.equal(frames.at(-1).fallback,true)
  assert.equal(usageReads,0)
  assert.equal(handlers.pick({index:5}).ok,false)
  assert.equal(handlers.pick({index:1}).ok,true)
  await flush()
  assert.equal(frames.at(-1).source,'local')
  assert.equal(frames.at(-1).metrics.cpu,10)
  assert.equal(usageReads,1)
  focus({context:null})
  await flush()
  assert.equal(frames.at(-1).picked,1)
  handlers.pick({index:2})
  await flush()
  assert.equal(frames.at(-1).source,'basic')
  assert.equal(frames.at(-1).usage,null)
  assert.equal(frames.at(-1).fallback,false)
  assert.equal(frames.at(-1).history.length,1)
  handlers.pick({index:0})
  await flush()
  assert.equal(frames.at(-1).picked,0)
  assert.equal(frames.at(-1).fallback,true)
})
