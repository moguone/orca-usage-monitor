import assert from 'node:assert/strict'

// Deliberately independent of orca-plugin.json. Review access changes separately
// from display text, translations and new preferences.
const execution = 'trusted-worker'
const capabilities = [{kind:'settings:own'}]
const contributions = {
  panels: ['monitor'],
  commands: ['monitor.open'],
  statusBarItems: ['metrics']
}

export function checkManifestAccess(plugin) {
  assert.equal(plugin.execution, execution, 'Unexpected plugin execution profile')
  assert.deepEqual(plugin.capabilities, capabilities, 'Unexpected plugin capabilities')
  assert.deepEqual(Object.keys(plugin.contributes).sort(), [...Object.keys(contributions), 'settings'].sort(),
    'Review any new contribution types')
  for (const [kind, ids] of Object.entries(contributions)) {
    assert.deepEqual(plugin.contributes[kind].map(item => item.id).sort(), ids, 'Review ' + kind)
  }
}

export function checkInspectedAccess(report, plugin) {
  assert.equal(report?.ok, true, 'Orca inspection failed')
  const installed = report.result?.plugin
  assert.equal(installed?.pluginKey, 'local.' + plugin.id, 'Inspect the checkout root')
  assert.equal(installed.version, plugin.version, 'Inspect the current version')
  const grants = installed.grants
  assert.equal(grants?.execution, execution, 'Unexpected worker execution profile')
  assert.deepEqual(grants.capabilities.map(({description, ...access}) => access), capabilities,
    'Orca reported unreviewed capabilities')
  const kinds = Object.entries(contributions).flatMap(([kind, ids]) => ids.map(() => kind))
  assert.deepEqual(grants.contributions.map(item => item.kind).sort(), kinds.sort(),
    'Orca reported unreviewed contributions')
}
