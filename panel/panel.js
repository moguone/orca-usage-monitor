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

function metric(key, title, value, left, right, color, data, compact) {
  const gradient = (data.alias ? 'ssh-' : 'local-') + key
  const box = node('div', null, 'metric')
  box.style.setProperty('--ink', 'var(--' + color + ')')
  if (compact) box.append(node('span', title), node('b', value))
  else box.append(line(title, value))
  const points = data.history.filter(p => p[key] != null && data.at - p.at < 60000)
  if (points.length > 1) {
    const chart = svg(box, 'svg', { viewBox: '0 0 300 54', preserveAspectRatio: 'none', class: 'chart', 'aria-hidden': 'true' })
    const g = svg(svg(chart,'defs',{}),'linearGradient',{id:gradient, x2:0, y2:1})
    svg(g,'stop',{offset:0,'stop-color':'var(--ink)','stop-opacity':0.3})
    svg(g,'stop',{offset:1,'stop-color':'var(--ink)','stop-opacity':0.02})
    svg(chart,'path',{d:'M0 3H300M0 27H300M0 51H300', stroke:'var(--border)', 'stroke-dasharray':'2 4'})
    const xy = points.map(p => [300 - (data.at - p.at) / 200, 51 - 0.48 * p[key]])
    const d = 'M' + xy.map(p => p.join(' ')).join(' L')
    svg(chart,'path',{d: d+' V53 H'+xy[0][0]+' Z', fill:'url(#'+gradient+')'})
    svg(chart,'path',{d, stroke:'var(--ink)', 'stroke-width':1.75, 'stroke-linejoin':'round', fill:'none','vector-effect':'non-scaling-stroke'})
  }
  if (!compact) box.append(line(left, right, 'muted'))
  return box
}

function appendQuota(box, name, q, now) {
  if (!q) return
  const el = node('div', null, 'quota')
  const expired = q.resetsAt && q.resetsAt <= now
  const value = used ? q.usedPercent : 100 - q.usedPercent
  const heading = line(name, expired ? '—' : percent(value))
  if (!expired && q.usedPercent >= 90) heading.lastChild.className = 'warn'
  el.append(heading)
  const rail = node('div', null, 'track')
  const fill = node('div')
  fill.style.width = (expired ? 0 : value) + '%'
  rail.append(fill)
  el.append(rail)
  const time = expired ? tr('更新待ち', 'Awaiting refresh') : q.resetsAt
    ? tr('リセットまで ', 'Resets in ') + duration(q.resetsAt-now)
    : tr('リセット日時不明', 'Reset time unknown')
  el.append(line(time, date(q.resetsAt), 'muted'))
  box.append(el)
}

function money(amount, code) {
  if (amount == null) return '—'
  return new Intl.NumberFormat(locale, {style:'currency', currency:code, currencyDisplay:'narrowSymbol'}).format(amount)
}

function provider(key, title, p, now) {
  const box = node('article')
  box.style.setProperty('--ink', 'var(--' + key + ')')
  box.append(node('h3', title))
  if (!p) {
    box.append(node('p', tr('利用枠を取得できません', 'Usage unavailable'), 'stamp muted'))
    return box
  }
  if (p.fromSystemCli) box.append(node('p',tr('Codex CLI · 標準アカウント','Codex CLI · System account'),'muted'))
  appendQuota(box, tr('5時間', '5 hours'), p.session, now)
  appendQuota(box, tr('週間', 'Weekly'), p.weekly, now)
  appendQuota(box, tr('Fable・週間', 'Fable · Weekly'), p.fableWeekly, now)
  const extra = p.extraUsage
  if (extra?.unit === 'credits') {
    box.append(line(tr('クレジット残高','Credit balance'),
      extra.unlimited ? tr('無制限','Unlimited') : fmt.format(extra.balance), 'detail'))
  }
  const tickets = p.rateLimitResetCredits
  if (tickets) {
    const expiry = tickets.nextExpiresAt
    const past = expiry && expiry <= now
    const label = past ? tr('更新待ち','Awaiting refresh') :
      (tickets.availableCount + tr(' 回','')) + (expiry ? ' · ' + tr('次の期限 ', 'Next expiry ') + date(expiry) : '')
    box.append(line(tr('無料リセット','Free resets'), label, 'detail'))
  }
  if (extra?.unit === 'currency') {
    const off = extra.enabled === false ? tr('（オフ）',' (off)') : ''
    box.append(line(tr('追加使用量・今月','Extra usage this month') + off,
      money(extra.spent, extra.currencyCode) + ' / ' + money(extra.spendLimit, extra.currencyCode), 'detail'))
  }
  const stale = p.status !== 'ok' || !p.updatedAt || now - p.updatedAt > 30 * 60000
  if (stale) box.className = 'stale'
  box.append(node('div', (stale ? tr('前回の値 · ', 'Previous reading · ') : tr('最終取得 ', 'Updated ')) + date(p.updatedAt), 'stamp ' + (stale ? 'warn' : 'muted')))
  return box
}

function pressureLine(pressure) {
  if (pressure?.some10 != null) {
    return line(tr('メモリ待ち（PSI・10秒）','Memory stalls · PSI 10s'),
      pressure.some10.toFixed(2) + '%', 'readout')
  }
  const level = pressure?.level
  const names = {
    normal: tr('正常','Normal'), warning: tr('注意','Warning'), critical: tr('危険','Critical')
  }
  const row = line(tr('メモリプレッシャー','Memory pressure'), names[level] || '—', 'readout')
  if (level) row.lastChild.classList.add('level', level)
  return row
}

function diskLine(disk) {
  const row = line(tr('ディスク空き容量','Free disk space'), '—', 'readout')
  if (!disk) return row
  const { available, total } = disk
  const free = available === 0 ? '0 B' : available < 1024 ** 2 ? '< 1 MiB'
    : available < 1024 ** 3 ? fmt.format(Math.floor(available / 1024 ** 2)) + ' MiB'
    : gb(available) + ' GiB'
  row.lastChild.replaceChildren(node('span', free), node('small', '/ ' + gb(total) + ' GiB'))
  return row
}

function drawMachine(data, compact, display) {
  const { metrics: m, error } = data
  const remote = !!data.alias
  const dot = $(remote ? 'remoteDot' : 'dot')
  const info = $(remote ? 'remoteInfo' : 'info')
  const container = $(remote ? 'remoteMetrics' : 'metrics')
  dot.className = m ? 'live' : ''
  const errors = {
    key:tr('ホスト鍵を確認できません。ターミナルで接続先を確認してください。','Host key not verified. Check the server in Terminal.'),
    auth:tr('SSH 認証に失敗しました。対話なしで接続できるか確認してください。','SSH authentication failed. Check non-interactive access.'),
    unsupported:tr('接続先は macOS または Linux に対応しています。','Use a macOS or Linux destination.'),
    connect:tr('SSH 接続に失敗しました。更新ボタンで再試行できます。','SSH connection failed. Press refresh to retry.'),
    format:tr('接続先の計測値を読み取れません。','Could not parse host metrics.'),
    local:tr('計測できません。再試行しています。','Metrics unavailable. Retrying.')
  }
  info.hidden = !!m
  info.classList.toggle('warn', !!error)
  info.textContent = m ? '' : errors[error] || tr('計測中…','Measuring…')
  container.replaceChildren()
  if (!m) return
  const ram = m.total && m.used != null ? 100 * m.used / m.total : null
  const capacity = gb(m.used) + ' / ' + gb(m.total) + ' GiB'
  const swap = display.showSwap === false ? '' : tr('スワップ ','Swap ') + (m.swap == null ? '—' : gb(m.swap) + ' GiB')
  const memory = display.showMemory !== false
  if (display.showCpu !== false) {
    container.append(metric('cpu', compact ? 'CPU' : tr('CPU 使用率','CPU'), percent(m.cpu),
      tr('直近60秒','Last 60 seconds'), tr('現在','Now'), 'cpu', data, compact))
  }
  if (memory) {
    container.append(metric('memory', compact ? tr('メモリ','Memory') : tr('メモリ使用量','Memory'),
      percent(ram), capacity, swap, 'mem', data, compact))
  }
  if (compact && memory) {
    const detail = line(capacity, swap, 'muted')
    detail.classList.add('stats')
    container.append(detail)
  } else if (!memory && swap) {
    container.append(line(tr('スワップ','Swap'), m.swap == null ? '—' : gb(m.swap) + ' GiB', 'readout'))
  }
  if (display.showPressure !== false) container.append(pressureLine(m.pressure))
  if (display.showDisk !== false) container.append(diskLine(m.disk))
}

function draw(data) {
  const now = Date.now()
  $('machine').textContent = data.localLabel || 'Usage Monitor'
  updateChoices(data)
  document.body.classList.toggle('dual', !!data.remote)
  const display = data.display || {}
  for (const control of controls) {
    if (!control.disabled) control.checked = display[control.name] !== false
  }
  drawMachine(data.local, !!data.remote, display)
  $('remote').hidden = !data.remote
  $('remoteName').textContent = data.remote?.alias || ''
  if (data.remote) drawMachine(data.remote, true, display)
  else $('remoteMetrics').replaceChildren()
  const state = display.showUsage === false ? 'disabled' : data.usage?.state
  $('accounts').hidden = state !== 'ready'
  $('providers').replaceChildren()
  if (state === 'ready') {
    $('providers').append(provider('codex','Codex',data.usage.rates.codex,now),
      provider('claude','Claude Code',data.usage.rates.claude,now))
  }
  const notes = {
    ready:'',
    disabled:'',
    missing:tr('利用枠の情報がありません。Orca 標準の使用状況を確認してください。','No usage data. Check Usage in Orca.'),
    error:tr('Orca CLI から利用枠を取得できませんでした。','Could not read usage from Orca.')
  }
  $('note').textContent = notes[state] ?? (data.local.metrics ? tr('利用枠を取得中…','Reading usage…') : '')
  $('note').hidden = !$('note').textContent
}

function setMode(next) {
  used = next
  $('left').setAttribute('aria-pressed', String(!used))
  $('used').setAttribute('aria-pressed', String(used))
  if (current) draw(current)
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
  ['showDisk',tr('ディスク空き容量','Free disk space')],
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

async function watch(refresh = false) {
  try {
    await orca.plugin.request('watch', {refresh})
    if (Date.now() - lastUpdate > 20000 && lastUpdate !== 0) unavailable()
  } catch { unavailable() }
}

function unavailable() {
  current = null
  draw({local:{metrics:null,error:'local'}})
}

$('refresh').onclick = () => {
  $('refresh').disabled = true
  void watch(true)
  setTimeout(() => { $('refresh').disabled = false }, 15000)
}

orca.plugin.on('view', data => {
  lastUpdate = Date.now()
  current = data
  draw(current)
})
void watch()
setInterval(() => { void watch() }, 10000)
