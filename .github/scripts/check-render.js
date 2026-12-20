// Loaded only by the CI copy of the synthetic preview, after panel.js.
;(() => {
  const lang = location.hash === '#ja' ? 'ja' : 'en'
  const el = id => document.getElementById(id)
  function check(ok, label) {
    if (!ok) throw new Error('Panel check failed (' + lang + '): ' + label)
  }

  const labels = lang === 'ja'
    ? ['このMacの利用枠', 'ディスク使用量', 'メモリプレッシャー', '正常', '注意', '無料リセット']
    : ['Usage on this Mac', 'Disk usage', 'Memory pressure', 'Normal', 'Warning', 'Free resets']
  const text = document.body.innerText
  for (const label of ['Local Mac', 'build-mac', 'Codex', 'Claude Code', ...labels]) {
    check(text.includes(label), label)
  }
  check(!el('remote').hidden && !el('accounts').hidden, 'machine and account sections')
  check(document.querySelectorAll('svg.chart').length === 4, 'four charts')
  for (const [id, amount, total] of [['metrics', '258.3', '460.4'], ['remoteMetrics', '134.5', '230.1']]) {
    const disk = [...el(id).querySelectorAll('.readout')].find(row => row.firstChild.textContent === labels[1])
    check(disk?.querySelector('b span')?.textContent === amount + ' GiB', id + ' disk used')
    check(disk?.querySelector('small')?.textContent === '/ ' + total + ' GiB', id + ' disk total')
  }
  check(el('used').getAttribute('aria-pressed') === 'true', 'used by default')
  const value = () => document.querySelector('#providers .quota b').textContent
  check(value() === '28%', 'usage')
  el('left').click()
  check(value() === '72%', 'remaining quota')

  el('viewOptions').click()
  check(!el('preferences').hidden, 'view settings')
  document.querySelector('input[name="showDisk"]').click()
  for (const id of ['metrics', 'remoteMetrics']) {
    check(!el(id).innerText.includes(labels[1]), 'hide disk space in ' + id)
  }
  el('disconnect').click()
  check(el('remote').hidden && el('machine').textContent === 'Local Mac', 'disconnect')
  check(document.querySelectorAll('svg.chart').length === 2, 'local charts remain')
  document.documentElement.dataset.panelVerified = lang
})()
