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
  // Feed structured copies to match the real worker bridge. Count DOM changes
  // instead of using a machine-dependent timing budget.
  const charts = [...document.querySelectorAll('svg.chart')]
  const provider = el('providers').firstElementChild
  const view = structuredClone(demo)
  const emit = () => window.orca.plugin.show(structuredClone(view))
  const observer = new MutationObserver(() => {})
  observer.observe(document.body, {subtree:true,childList:true,attributes:true,characterData:true})
  emit()
  check(observer.takeRecords().length === 0, 'unchanged snapshot')
  const local = view.local
  local.at += 3000
  local.metrics.cpu = 43
  local.history.push({at:local.at,cpu:43,memory:68})
  emit()
  const mutations = observer.takeRecords()
  check(mutations.length > 0 && mutations.every(m => el('metrics').contains(m.target)),
    'local sample only updates the local area')
  check(mutations.every(m => !m.addedNodes.length && !m.removedNodes.length), 'reuse chart and text nodes')
  check(charts.every(svg => svg.isConnected), 'retain all four charts')
  check(el('metrics').innerText.includes('43%'), 'new CPU value')
  check(provider.isConnected, 'keep provider rows')
  observer.disconnect()

  // The sample clock is frozen. Exercise countdown, expiry and stale transitions
  // without waiting for a new provider reading.
  const clock = Date.now
  try {
    const currentTime = clock()
    const reset = view.usage.rates.codex.weekly.resetsAt
    Date.now = () => currentTime + 60000
    const countdown = () => document.querySelector('#providers article:nth-child(2) .quota .muted span').textContent
    const old = countdown()
    emit()
    check(countdown() !== old && provider.isConnected, 'countdown with stable rows')
    Date.now = () => reset
    emit()
    check(value() === '—' && provider.classList.contains('stale'), 'expiry and staleness')
    const ticket = provider.querySelectorAll('.detail')[1]
    check(ticket.lastChild.textContent === (lang === 'ja' ? '更新待ち' : 'Awaiting refresh'), 'expired reset credit')
  } finally {
    Date.now = clock
  }
  view.usageRevision++
  view.usage.rates.codex.weekly.usedPercent = 39
  emit()
  check(value() === '39%' && provider.isConnected, 'fresh rate update')
  window.orca.plugin.show(structuredClone(demo))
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
