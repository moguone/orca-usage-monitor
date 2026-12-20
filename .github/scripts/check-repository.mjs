// Run from the checkout root. No packages or plugin runtime required.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, posix } from 'node:path'
import { checkInspectedAccess, checkManifestAccess } from './access-policy.mjs'

const files = new Set(execFileSync('git', ['ls-files', '-z'], {encoding:'utf8'}).split('\0').filter(Boolean))
const read = path => readFileSync(path, 'utf8')
const plugin = JSON.parse(read('orca-plugin.json'))
checkManifestAccess(plugin)
if (process.argv.includes('--inspect')) {
  checkInspectedAccess(JSON.parse(read(0)), plugin)
  console.log('Verified the Orca inspection against the plugin access policy')
}
const version = 'v' + plugin.version
if (process.env.GITHUB_REF_TYPE === 'tag') {
  assert.equal(process.env.GITHUB_REF_NAME, version, 'Tag must match orca-plugin.json')
}

for (const file of files) {
  if (/\.[cm]?js$/.test(file)) execFileSync(process.execPath, ['--check', './' + file])
}

for (const doc of ['README.md', 'README.ja.md', 'CONTRIBUTING.md']) {
  const text = read(doc)
  for (const [, link] of text.matchAll(/(?:\]\(|<img\s+src=")([^\s")]+)/g)) {
    const [path] = link.split('#')
    if (!path || /^https?:\/\//.test(path)) continue
    const target = posix.join(dirname(doc), path)
    assert.ok(files.has(target), doc + ' references a missing file: ' + target)
    if (target.endsWith('.png')) {
      assert.equal(readFileSync(target).subarray(0,8).toString('hex'), '89504e470d0a1a0a', target)
    }
  }
  if (doc.startsWith('README')) {
    const source = new URL(plugin.repository).pathname.slice(1)
    assert.ok(text.includes('orca plugin install ' + source + '@' + version),
      doc + ' must include the install command for ' + version)
  }
}
console.log('Checked manifest access, JavaScript files, documentation links and release version ' + version)
