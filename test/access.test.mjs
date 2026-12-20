import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkInspectedAccess, checkManifestAccess } from '../.github/scripts/access-policy.mjs'

const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))

function example() {
  return {
    ok: true,
    result: {plugin: {
      pluginKey: 'local.' + manifest.id,
      version: manifest.version,
      grants: {
        execution: 'trusted-worker',
        capabilities: [{kind:'settings:own',description:'Plugin preferences'}],
        contributions: ['panels','commands','statusBarItems'].map(kind => ({kind}))
      }
    }}
  }
}

test('the manifest and inspected grants match the reviewed access policy', () => {
  checkManifestAccess(manifest)
  checkInspectedAccess(example(), manifest)
})

test('changes to declared capabilities, execution or contributions require review', () => {
  for (const change of [
    p => { p.execution = 'sandboxed-ui' },
    p => { p.capabilities.push({kind:'workspace:read'}) },
    p => { p.capabilities[0].kind = 'storage:own' },
    p => { p.contributes.events = [{on:'workspace.changed'}] },
    p => { p.contributes.commands.push({id:'monitor.extra'}) }
  ]) {
    const plugin = structuredClone(manifest)
    change(plugin)
    assert.throws(() => checkManifestAccess(plugin), assert.AssertionError)
  }
})

test('unexpected effective grants or missing inspection data fail closed', () => {
  for (const change of [
    p => { p.grants.execution = 'declarative' },
    p => { p.grants.capabilities.push({kind:'terminal:read'}) },
    p => { p.grants.contributions.push({kind:'hooks'}) },
    p => { p.pluginKey = 'local.another' },
    p => { p.version = 'different' },
    p => { delete p.grants }
  ]) {
    const report = example()
    change(report.result.plugin)
    assert.throws(() => checkInspectedAccess(report, manifest), assert.AssertionError)
  }
  assert.throws(() => checkInspectedAccess({ok:false}, manifest), assert.AssertionError)
})
