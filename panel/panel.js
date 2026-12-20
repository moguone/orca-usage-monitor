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

function metric(key, title, value, left, right, color, data) {
  const box = node('div', null, 'metric')
  box.style.setProperty('--ink', 'var(--' + color + ')')
  box.append(line(title, value))
  const points = data.history.filter(p => p[key] != null && data.at - p.at < 60000)
  if (points.length > 1) {
    const chart = svg(box, 'svg', { viewBox: '0 0 300 54', preserveAspectRatio: 'none', class: 'chart', 'aria-hidden': 'true' })
    const g = svg(svg(chart,'defs',{}),'linearGradient',{id:key, x2:0, y2:1})
    svg(g,'stop',{offset:0,'stop-color':'var(--ink)','stop-opacity':0.3})
    svg(g,'stop',{offset:1,'stop-color':'var(--ink)','stop-opacity':0.02})
    svg(chart,'path',{d:'M0 3H300M0 27H300M0 51H300', stroke:'var(--border)', 'stroke-dasharray':'2 4'})
    const xy = points.map(p => [300 - (data.at - p.at) / 200, 51 - 0.48 * p[key]])
    const d = 'M' + xy.map(p => p.join(' ')).join(' L')
    svg(chart,'path',{d: d+' V53 H'+xy[0][0]+' Z', fill:'url(#'+key+')'})
    svg(chart,'path',{d, stroke:'var(--ink)', 'stroke-width':1.75, 'stroke-linejoin':'round', fill:'none','vector-effect':'non-scaling-stroke'})
  }
  box.append(line(left, right, 'muted'))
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

function draw(data) {
  const now = Date.now()
  const m = data.metrics
  $('machine').textContent = data.label
  $('dot').className = m ? 'live' : ''
  const info = {
    local:tr('この Mac', 'This Mac'), paired:tr('接続中…','Connecting…'),
    peer:tr('ペアリング先', 'Paired Mac'), basic:tr('ペアリング先・簡易表示', 'Paired Mac · Basic'),
    offline:tr('計測できません。再接続を待っています。','Metrics unavailable. Retrying.'),
    unknown:tr('実行端末を特定できません','Workspace host unknown'),
    ssh:tr('SSH だけの接続は対象外です','Plain SSH is unsupported')
  }
  $('info').textContent = [info[data.source] || '—', data.fallback ? tr('端末未判定・候補を表示', 'Host unknown · preview') : ''].filter(Boolean).join(' · ')
  const select = $('target')
  const options = [tr('自動','Auto'),tr('この Mac','This Mac'), ...(data.peers || [])]
  select.hidden = options.length === 2 && !data.picked && data.source === 'local'
  if (select.dataset.options !== JSON.stringify(options)) {
    select.dataset.options = JSON.stringify(options)
    select.replaceChildren(...options.map((name,i) => new Option(name, String(i))))
  }
  select.value = String(data.picked || 0)
  $('metrics').replaceChildren()
  if (m) {
    const ram = m.total && m.used != null ? 100 * m.used / m.total : null
    if (data.source === 'basic') {
      $('metrics').append(line(tr('平均負荷（1分）','Load average · 1 min'), m.load == null ? '—' : m.load.toFixed(2),'metric'))
    } else {
      $('metrics').append(metric('cpu',tr('CPU 使用率','CPU'),percent(m.cpu),
        tr('直近60秒', 'Last 60 seconds'), tr('現在','Now'),'cpu',data))
    }
    if (m.pressureBased) {
      $('metrics').append(metric('memory',tr('メモリ余力（推定）','Est. memory available'),
        percent(ram == null ? null : 100-ram), 'macOS · memory_pressure', '', 'mem',data))
    } else {
      $('metrics').append(metric('memory',tr('メモリ使用量','Memory'),percent(ram),
        gb(m.used) + ' / ' + gb(m.total) + ' GiB',
        m.swap === null ? '' : tr('スワップ ','Swap ') + gb(m.swap) + ' GiB','mem',data))
    }
  }
  $('accountCaption').textContent = data.source === 'basic'
    ? tr('このMacの利用枠','Usage on this Mac') : tr('アカウントの利用枠','Account usage')
  const state = data.usage?.state
  $('accounts').hidden = state !== 'ready'
  $('providers').replaceChildren()
  if (state === 'ready') {
    $('providers').append(provider('codex','Codex',data.usage.rates.codex,now),
      provider('claude','Claude Code',data.usage.rates.claude,now))
  }
  const notes = {
    ready:'',
    disabled:tr('利用枠の取得はオフです。','Usage is turned off.'),
    missing:tr('利用枠の情報がありません。Orca 標準の使用状況を確認してください。','No usage data. Check Usage in Orca.'),
    error:tr('Orca CLI から利用枠を取得できませんでした。','Could not read usage from Orca.')
  }
  $('note').textContent = notes[state] ?? (m ? tr('利用枠を取得中…','Reading usage…') : '')
  $('note').hidden = !$('note').textContent
}

function setMode(next) {
  used = next
  $('left').setAttribute('aria-pressed', String(!used))
  $('used').setAttribute('aria-pressed', String(used))
  if (current) draw(current)
}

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
  draw({source:'offline',label:'Usage Monitor',metrics:null})
}

$('target').setAttribute('aria-label', tr('表示する端末','Monitor host'))
$('target').onchange = async () => {
  try { await orca.plugin.request('pick', {index:Number($('target').value)}) }
  catch { unavailable() }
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
