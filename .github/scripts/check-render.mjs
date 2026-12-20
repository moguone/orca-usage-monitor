// Inspect the DOM produced by Chrome, excluding the HTML preview's inline source.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const [, , file, language] = process.argv
const dom = readFileSync(file, 'utf8')
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
const text = dom.replace(/<[^>]*>/g, ' ')
const labels = language === 'ja'
  ? ['このMacの利用枠', 'ディスク空き容量', 'メモリプレッシャー', '正常', '注意', '無料リセット']
  : ['Usage on this Mac', 'Free disk space', 'Memory pressure', 'Normal', 'Warning', 'Free resets']
for (const label of ['Local Mac', 'build-mac', 'Codex', 'Claude Code', ...labels]) {
  assert.ok(text.includes(label), 'Missing panel content: ' + label)
}
assert.match(dom, /<button\b[^>]*id="used"[^>]*aria-pressed="true"/)
assert.equal((dom.match(/<svg\b[^>]*class="chart"/g) || []).length, 4)
assert.doesNotMatch(dom, /<(?:section|div)\b[^>]*id="(?:remote|accounts)"[^>]*\bhidden\b/)
console.log('Verified the ' + language + ' panel')
