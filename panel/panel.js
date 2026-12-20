'use strict'
const $ = id => document.getElementById(id)
const ja = /^ja/i.test(window.orca?.locale || navigator.language)
const tr = (jp, en) => ja ? jp : en
const locale = tr('ja-JP', 'en-US')
const fmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 })
const dates = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const date = at => at ? dates.format(at) : '—'
const percent = n => n == null ? '—' : fmt.format(Math.round(n * 10) / 10) + '%'
const gb = n => n == null ? '—' : (n / 1024 ** 3).toFixed(1)
const svgNS = 'http://www.w3.org/2000/svg'
let current
let used = true
let lastUpdate = 0

function node(tag, content, cls) {
  const el = document.createElement(tag)
  if (content != null) el.textContent = content
  if (cls) el.className = cls
  return el
}

function line(a, b, cls = '') {
  const el = node('div', null, 'row ' + cls)
  el.append(node('span', a), node(cls === 'muted' ? 'span' : 'b', b))
  return el
}

function duration(ms) {
  const minutes = Math.max(1, Math.ceil(ms / 60000))
  const h = Math.floor(minutes / 60)
  const d = Math.floor(h / 24)
  const day = tr('日', 'd'), hour = tr('時間', 'h'), min = tr('分', 'm')
  if (d) return d + day + (h % 24 ? ' ' + h % 24 + hour : '')
  return (h ? h + hour + ' ' : '') + (minutes % 60 || !h ? minutes % 60 + min : '').trim()
}

function svg(parent, type, attrs) {
  const el = document.createElementNS(svgNS, type)
  for (const [k,v] of Object.entries(attrs)) el.setAttribute(k, v)
  parent.append(el)
  return el
}

// Only change the live DOM when the displayed value actually changed.
function setText(el, value) {
  if (el.textContent === value) return
  if (el.firstChild && value) el.firstChild.data = value
  else el.textContent = value
}

function setHidden(el, hidden) {
  if (el.hidden !== hidden) el.hidden = hidden
}

function createMetric(container, key, title, color, remote, compact) {
  const gradient = (remote ? 'ssh-' : 'local-') + key
  const box = node('div', null, 'metric')
  box.style.setProperty('--ink', 'var(--' + color + ')')
  const heading = compact ? box : line(title, '')
  if (compact) box.append(node('span', title), node('b'))
  else box.append(heading)
  const number = heading.lastChild
  const chart = svg(box, 'svg', {viewBox:'0 0 300 54', preserveAspectRatio:'none', class:'chart', 'aria-hidden':'true'})
  const g = svg(svg(chart,'defs',{}),'linearGradient',{id:gradient, x2:0, y2:1})
  svg(g,'stop',{offset:0,'stop-color':'var(--ink)','stop-opacity':0.3})
  svg(g,'stop',{offset:1,'stop-color':'var(--ink)','stop-opacity':0.02})
  svg(chart,'path',{d:'M0 3H300M0 27H300M0 51H300', stroke:'var(--border)', 'stroke-dasharray':'2 4'})
  const area = svg(chart,'path',{fill:'url(#'+gradient+')'})
  const stroke = svg(chart,'path',{stroke:'var(--ink)', 'stroke-width':1.75, 'stroke-linejoin':'round', fill:'none','vector-effect':'non-scaling-stroke'})
  if (!compact && key === 'cpu') box.append(line(tr('直近60秒','Last 60 seconds'), tr('現在','Now'), 'muted'))
  container.append(box)
  return { box, update(value, data) {
    setText(number, percent(value))
    const points = data.history.filter(p => p[key] != null && data.at - p.at < 60000)
    chart.toggleAttribute('hidden', points.length < 2)
    if (points.length < 2) return
    const x = p => 300 - (data.at - p.at) / 200
    const d = 'M' + points.map(p => x(p) + ' ' + (51 - 0.48 * p[key])).join(' L')
    if (stroke.getAttribute('d') !== d) {
      stroke.setAttribute('d', d)
      area.setAttribute('d', d + ' V53 H' + x(points[0]) + ' Z')
    }
  }}
}

function createQuota(box, name) {
  const el = node('div', null, 'quota')
  const heading = line(name, '')
  const rail = node('div', null, 'track')
  const fill = node('div')
  rail.append(fill)
  const caption = line('', '', 'muted')
  el.append(heading, rail, caption)
  box.append(el)
  return (q, now) => {
    const expired = q.resetsAt && q.resetsAt <= now
    const value = used ? q.usedPercent : 100 - q.usedPercent
    setText(heading.lastChild, expired ? '—' : percent(value))
    heading.lastChild.classList.toggle('warn', !expired && q.usedPercent >= 90)
    const width = (expired ? 0 : value) + '%'
    if (fill.style.width !== width) fill.style.width = width
    const time = expired ? tr('更新待ち','Awaiting refresh') : q.resetsAt
      ? tr('リセットまで ', 'Resets in ') + duration(q.resetsAt-now)
      : tr('リセット日時不明','Reset time unknown')
    setText(caption.firstChild, time)
    setText(caption.lastChild, date(q.resetsAt))
    if (!q.resetsAt || expired) return Infinity
    // Countdown text changes at minute boundaries relative to the reset.
    return now + ((q.resetsAt - now - 1) % 60000) + 1
  }
}

function money(amount, code) {
  if (amount == null) return '—'
  return new Intl.NumberFormat(locale, {style:'currency', currency:code, currencyDisplay:'narrowSymbol'}).format(amount)
}

function createProvider(key, title) {
  const box = node('article')
  box.style.setProperty('--ink', 'var(--' + key + ')')
  const heading = node('h3', title)
  let shape, quotas, credits, tickets, currency, stamp

  function setup(p) {
    box.replaceChildren(heading)
    box.classList.remove('stale')
    quotas = []
    credits = tickets = currency = stamp = null
    if (!p) {
      box.append(node('p', tr('利用枠を取得できません','Usage unavailable'), 'stamp muted'))
      return
    }
    if (p.fromSystemCli) box.append(node('p',tr('Codex CLI · 標準アカウント','Codex CLI · System account'),'muted'))
    for (const [field, name] of [
      ['session', tr('5時間','5 hours')], ['weekly', tr('週間','Weekly')],
      ['fableWeekly', tr('Fable・週間','Fable · Weekly')]
    ]) {
      if (p[field]) quotas.push({field, update:createQuota(box, name)})
    }
    function detail(name) {
      const row = line(name, '', 'detail')
      box.append(row)
      return row
    }
    if (p.extraUsage?.unit === 'credits') credits = detail(tr('クレジット残高','Credit balance'))
    if (p.rateLimitResetCredits) tickets = detail(tr('無料リセット','Free resets'))
    if (p.extraUsage?.unit === 'currency') currency = detail('')
    stamp = node('div', '', 'stamp')
    box.append(stamp)
  }

  function update(p, now) {
    const layout = p ? [!!p.fromSystemCli, !!p.session, !!p.weekly, !!p.fableWeekly,
      p.extraUsage?.unit, !!p.rateLimitResetCredits].join('/') : 'missing'
    if (shape !== layout) {
      shape = layout
      setup(p)
    }
    if (!p) return Infinity
    let next = Infinity
    for (const q of quotas) next = Math.min(next, q.update(p[q.field], now))
    const extra = p.extraUsage
    if (credits) setText(credits.lastChild, extra.unlimited ? tr('無制限','Unlimited') : fmt.format(extra.balance))
    if (tickets) {
      const {availableCount, nextExpiresAt: expiry} = p.rateLimitResetCredits
      if (expiry > now) next = Math.min(next, expiry)
      setText(tickets.lastChild, expiry && expiry <= now ? tr('更新待ち','Awaiting refresh') :
        availableCount + tr(' 回','') + (expiry ? ' · ' + tr('次の期限 ', 'Next expiry ') + date(expiry) : ''))
    }
    if (currency) {
      const off = extra.enabled === false ? tr('（オフ）',' (off)') : ''
      setText(currency.firstChild, tr('追加使用量・今月','Extra usage this month') + off)
      setText(currency.lastChild, money(extra.spent, extra.currencyCode) + ' / ' + money(extra.spendLimit, extra.currencyCode))
    }
    const staleAt = p.updatedAt + 30 * 60000 + 1
    const stale = p.status !== 'ok' || !p.updatedAt || now >= staleAt
    box.classList.toggle('stale', stale)
    stamp.classList.toggle('warn', stale)
    stamp.classList.toggle('muted', !stale)
    setText(stamp, (stale ? tr('前回の値 · ', 'Previous reading · ') : tr('最終取得 ', 'Updated ')) + date(p.updatedAt))
    return stale ? next : Math.min(next, staleAt)
  }
  return { box, update }
}

let accountView
function drawUsage(data) {
  const now = Date.now()
  const state = data.display?.showUsage === false ? 'disabled' : data.usage?.state
  setHidden($('accounts'), state !== 'ready')
  if (state !== 'ready') {
    // Release the detached renderers and their values on opt-out.
    if (accountView) $('providers').replaceChildren()
    accountView = null
  } else {
    if (!accountView) {
      const codex = createProvider('codex', 'Codex')
      const claude = createProvider('claude', 'Claude Code')
      $('providers').replaceChildren(codex.box, claude.box)
      accountView = {codex, claude, next:0}
    }
    const view = accountView
    if (view.revision !== data.usageRevision || view.mode !== used || now >= view.next || now < view.at) {
      const {codex, claude} = data.usage.rates
      view.next = Math.min(view.codex.update(codex, now), view.claude.update(claude, now))
      view.at = now
      view.mode = used
      view.revision = data.usageRevision
    }
  }
  const notes = {
    ready:'', disabled:'',
    missing:tr('利用枠の情報がありません。Orca 標準の使用状況を確認してください。','No usage data. Check Usage in Orca.'),
    error:tr('Orca CLI から利用枠を取得できませんでした。','Could not read usage from Orca.')
  }
  const note = notes[state] ?? (data.local.metrics ? tr('利用枠を取得中…','Reading usage…') : '')
  setText($('note'), note)
  setHidden($('note'), !note)
}

const errors = {
  key:tr('ホスト鍵を確認できません。ターミナルで接続先を確認してください。','Host key not verified. Check the server in Terminal.'),
  auth:tr('SSH 認証に失敗しました。対話なしで接続できるか確認してください。','SSH authentication failed. Check non-interactive access.'),
  unsupported:tr('接続先は macOS または Linux に対応しています。','Use a macOS or Linux destination.'),
  connect:tr('SSH 接続に失敗しました。更新ボタンで再試行できます。','SSH connection failed. Press refresh to retry.'),
  format:tr('接続先の計測値を読み取れません。','Could not parse host metrics.'),
  local:tr('計測できません。再試行しています。','Metrics unavailable. Retrying.')
}

function createMachine(container, remote, compact, display) {
  container.replaceChildren()
  const cpu = display.showCpu === false ? null : createMetric(container, 'cpu',
    compact ? 'CPU' : tr('CPU 使用率','CPU'), 'cpu', remote, compact)
  const memory = display.showMemory === false ? null : createMetric(container, 'memory',
    compact ? tr('メモリ','Memory') : tr('メモリ使用量','Memory'), 'mem', remote, compact)
  let capacity, swap
  if (memory) {
    const detail = line('', '', 'muted')
    capacity = detail.firstChild
    if (display.showSwap !== false) swap = detail.lastChild
    if (compact) {
      detail.classList.add('stats')
      container.append(detail)
    } else memory.box.append(detail)
  } else if (display.showSwap !== false) {
    const row = line(tr('スワップ','Swap'), '', 'readout')
    swap = row.lastChild
    container.append(row)
  }
  function readout(title) {
    const row = line(title,'','readout')
    container.append(row)
    return row
  }
  const pressure = display.showPressure === false ? null : readout('')
  const disk = display.showDisk === false ? null : readout(tr('ディスク使用量','Disk usage'))
  if (disk) disk.lastChild.replaceChildren(node('span'),node('small'))

  return data => {
    const m = data.metrics
    cpu?.update(m.cpu, data)
    memory?.update(m.total && m.used != null ? 100*m.used/m.total : null, data)
    if (capacity) setText(capacity, gb(m.used) + ' / ' + gb(m.total) + ' GiB')
    if (swap) setText(swap, (memory ? tr('スワップ ','Swap ') : '') + (m.swap == null ? '—' : gb(m.swap) + ' GiB'))
    if (pressure) updatePressure(pressure, m.pressure)
    if (disk) updateDisk(disk, m.disk)
  }
}

function updatePressure(row, pressure) {
  const psi = pressure?.some10 != null
  const level = pressure?.level
  const names = {
    normal: tr('正常','Normal'), warning: tr('注意','Warning'), critical: tr('危険','Critical')
  }
  setText(row.firstChild, psi ? tr('メモリ待ち（PSI・10秒）','Memory stalls · PSI 10s') : tr('メモリプレッシャー','Memory pressure'))
  setText(row.lastChild, psi ? pressure.some10.toFixed(2) + '%' : names[level] || '—')
  const cls = level ? 'level ' + level : ''
  if (row.lastChild.className !== cls) row.lastChild.className = cls
}

function updateDisk(row, disk) {
  const value = row.lastChild
  if (!disk) {
    setText(value.firstChild, '—')
    setText(value.lastChild, '')
    return
  }
  const { used, total } = disk
  const amount = used === 0 ? '0 B' : used < 1024 ** 2 ? '< 1 MiB'
    : used < 1024 ** 3 ? fmt.format(Math.floor(used / 1024 ** 2)) + ' MiB'
    : gb(used) + ' GiB'
  setText(value.firstChild, amount)
  setText(value.lastChild, '/ ' + gb(total) + ' GiB')
}

function machineView(remote) {
  const dot = $(remote ? 'remoteDot' : 'dot')
  const info = $(remote ? 'remoteInfo' : 'info')
  const container = $(remote ? 'remoteMetrics' : 'metrics')
  let layout, at, update
  return (data, compact, display) => {
    const ready = !!data?.metrics
    dot.classList.toggle('live', ready)
    setHidden(info, ready || !data)
    info.classList.toggle('warn', !!data?.error)
    setText(info, ready || !data ? '' : errors[data.error] || tr('計測中…','Measuring…'))
    if (!ready) {
      if (update) container.replaceChildren()
      update = null
      return
    }
    // An SSH update does not invalidate the local graph (or vice versa).
    const shape = [data.alias, compact, display.showCpu, display.showMemory,
      display.showSwap, display.showPressure, display.showDisk].join('/')
    if (!update || layout !== shape) {
      layout = shape
      update = createMachine(container, remote, compact, display)
    } else if (at === data.at) return
    at = data.at
    update(data)
  }
}

const drawLocal = machineView(false)
const drawRemote = machineView(true)

function draw(data) {
  setText($('machine'), data.localLabel || 'Usage Monitor')
  updateChoices(data)
  document.body.classList.toggle('dual', !!data.remote)
  const display = data.display || {}
  for (const control of controls) {
    const checked = display[control.name] !== false
    if (!control.disabled && control.checked !== checked) control.checked = checked
  }
  drawLocal(data.local, !!data.remote, display)
  setHidden($('remote'), !data.remote)
  setText($('remoteName'), data.remote?.alias || '')
  drawRemote(data.remote, true, display)
  drawUsage(data)
}

function setMode(next) {
  if (next === used) return
  used = next
  $('left').setAttribute('aria-pressed', String(!used))
  $('used').setAttribute('aria-pressed', String(used))
  if (current) drawUsage(current)
}

// The panel sends an exact name. The worker checks it against its own settings.
function updateChoices(data) {
  const names = data.aliases || []
  const choices = $('choices')
  const key = JSON.stringify([names, data.remote?.alias])
  if (choices.dataset.key === key) return
  choices.dataset.key = key
  choices.replaceChildren()
  for (const alias of ['', ...names]) {
    const button = node('button', alias || tr('このMacのみ','This Mac only'))
    button.setAttribute('aria-pressed', String(alias === (data.remote?.alias || '')))
    button.onclick = async () => {
      try {
        const result = await orca.plugin.request('pick', {alias})
        if (result?.ok) connections(false)
        else $('formError').textContent = tr('接続名を保存してから選択してください。','Save the alias before selecting it.')
      } catch { unavailable() }
    }
    choices.append(button)
  }
}

const controls = []
const visibility = [
  ['showCpu','CPU'],
  ['showMemory',tr('メモリ','Memory')],
  ['showSwap',tr('スワップ','Swap')],
  ['showPressure',tr('メモリプレッシャー','Memory pressure')],
  ['showDisk',tr('ディスク使用量','Disk usage')],
  ['showUsage',tr('AI 利用枠','AI usage')]
]
for (const [name, text] of visibility) {
  const label = node('label')
  const input = node('input')
  input.type = 'checkbox'
  input.name = name
  input.checked = true
  input.onchange = async () => {
    const checked = input.checked
    input.disabled = true
    $('visibilityError').textContent = ''
    try {
      await orca.host.call('settings.set', {key:name, value:checked})
    } catch {
      input.checked = !checked
      $('visibilityError').textContent = tr('表示設定を保存できませんでした。','Could not save display settings.')
    } finally { input.disabled = false }
  }
  controls.push(input)
  label.append(input, node('span',text))
  $('visibility').append(label)
}

function preferences(open) {
  $('preferences').hidden = !open
  $('viewOptions').setAttribute('aria-expanded',String(open))
  if (open) connections(false)
}
$('viewOptions').textContent = tr('表示','View')
$('visibility').setAttribute('aria-label', tr('表示する項目','Visible items'))
$('viewOptions').onclick = () => preferences($('preferences').hidden)

function connections(open) {
  if (open) preferences(false)
  $('connections').hidden = !open
  $('hosts').setAttribute('aria-expanded',String(open))
  $('formError').textContent = ''
  if (open) $('aliases').value = (current?.aliases || []).join(', ')
}
$('disconnect').textContent = tr('切断', 'Disconnect')
$('disconnect').onclick = async () => {
  try { await orca.plugin.request('pick', {alias:''}) }
  catch { unavailable() }
}
$('hosts').title = tr('SSH 接続先を選択','Choose an SSH host')
$('hosts').onclick = () => connections($('connections').hidden)
$('aliasesLabel').textContent = tr('SSH 接続名（カンマ区切り）','SSH aliases (comma-separated)')
$('hint').textContent = tr('保存後、上の接続名を選んで接続します。','After saving, select a name above to connect.')
$('save').textContent = tr('保存','Save')
$('aliasesForm').onsubmit = async event => {
  event.preventDefault()
  const value = $('aliases').value.trim()
  const names = value ? value.split(',').map(v=>v.trim()) : []
  if (names.length > 12 || names.some(s => !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(s))) {
    $('formError').textContent = tr('英数字・ドット・ハイフン・下線の接続名を12件まで入力してください。','Enter up to 12 names using letters, digits, dots, hyphens or underscores.')
    return
  }
  try {
    await orca.host.call('settings.set',{key:'sshHosts', value})
    $('formError').textContent = ''
    $('hint').textContent = tr('保存しました。接続名を選んでください。','Saved. Select a name above.')
  } catch {
    $('formError').textContent = tr('接続名を保存できませんでした。','Could not save SSH aliases.')
  }
}
document.addEventListener('keydown', event => { if (event.key === 'Escape') { connections(false); preferences(false) } })
$('accountCaption').textContent = tr('このMacの利用枠','Usage on this Mac')
$('left').textContent = tr('残り','Left')
$('used').textContent = tr('使用済み','Used')
$('left').onclick = () => setMode(false)
$('used').onclick = () => setMode(true)
$('refresh').title = tr('今すぐ更新','Refresh now')
$('refresh').setAttribute('aria-label', $('refresh').title)

let heartbeat
let paused = false
async function watch(refresh = false, snapshot = false) {
  if (paused) return
  try {
    await orca.plugin.request('watch', {refresh, snapshot: snapshot || !current})
    if (!paused && Date.now() - lastUpdate > 20000 && lastUpdate !== 0) unavailable()
  } catch { if (!paused) unavailable() }
}

function unavailable() {
  current = null
  lastUpdate = 0
  draw({local:{metrics:null,error:'local'}})
}

$('refresh').onclick = () => {
  $('refresh').disabled = true
  void watch(true)
  setTimeout(() => { $('refresh').disabled = false }, 15000)
}

orca.plugin.on('view', data => {
  if (paused) return
  lastUpdate = Date.now()
  current = data
  draw(current)
})

function resume() {
  clearInterval(heartbeat)
  paused = false
  lastUpdate = 0
  void watch(false, true)
  heartbeat = setInterval(() => { void watch() }, 10000)
}

// Orca normally disposes a closed sidebar. Suspend the heartbeat as well
// when the embedded page reports that the window has become hidden.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    resume()
    return
  }
  paused = true
  clearInterval(heartbeat)
  current = null
  drawUsage({display:{showUsage:false},local:{}})
})
resume()
