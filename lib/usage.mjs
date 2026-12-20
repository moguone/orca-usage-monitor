// This is the only boundary that reads the CLI account snapshot.
// Build a fresh allowlist. Never forward provider messages, identifiers or raw objects.
const number = x => Number.isFinite(x) && x >= 0 ? x : null
const percent = x => number(x) !== null && x <= 100 ? x : null
const time = x => number(x) && x <= 8640000000000000 ? x : null
const count = x => Number.isSafeInteger(x) && x >= 0 ? x : null

function quota(value) {
  const usedPercent = percent(value?.usedPercent)
  return usedPercent === null ? null : { usedPercent, resetsAt: time(value.resetsAt) }
}

function balance(value) {
  if (value?.unit === 'credits') {
    const unlimited = value.unlimited === true
    const amount = number(value.balance)
    return unlimited || amount !== null ? { unit: 'credits', balance: amount, unlimited } : null
  }
  if (value?.unit !== 'currency') return null
  const currencyCode = typeof value.currencyCode === 'string' && /^[A-Z]{3}$/.test(value.currencyCode)
    ? value.currencyCode : null
  if (!currencyCode) return null
  return {
    unit: 'currency', currencyCode,
    spent: number(value.spent), spendLimit: number(value.spendLimit),
    enabled: typeof value.enabled === 'boolean' ? value.enabled : null,
    resetsAt: time(value.resetsAt)
  }
}

function resets(value) {
  const availableCount = count(value?.availableCount)
  if (availableCount === null) return null
  return { availableCount, nextExpiresAt: availableCount ? time(value.nextExpiresAt) : null }
}

function provider(p, account) {
  if (!p || typeof p !== 'object') return null
  const slot = p.usageMetadata?.readingAccount
  // An old reading may still be present during account changes.
  if (slot && (slot.runtime !== 'host' ||
      (account && slot.accountId !== (account.activeAccountIdsByRuntime?.host === undefined
        ? account.activeAccountId : account.activeAccountIdsByRuntime.host)))) return null
  const updatedAt = time(p.updatedAt)
  if (p.status !== 'ok' && !updatedAt) return null
  const reading = {
    status: p.status === 'ok' ? 'ok' : 'stale',
    updatedAt,
    fromSystemCli: p.fromSystemCli === true,
    session: quota(p.session),
    weekly: quota(p.weekly),
    fableWeekly: quota(p.fableWeekly),
    extraUsage: balance(p.extraUsage),
    rateLimitResetCredits: resets(p.rateLimitResetCredits)
  }
  return reading.session || reading.weekly || reading.fableWeekly ||
    reading.extraUsage || reading.rateLimitResetCredits ? reading : null
}

export function extractUsage(snapshot) {
  const limits = snapshot?.rateLimits
  return {
    codex: provider(limits?.codex, snapshot?.codex),
    claude: provider(limits?.claude, snapshot?.claude)
  }
}

// Apply the same whitelist to data coming back from a paired Mac.
export function cleanUsage(value) {
  return extractUsage({ rateLimits: value })
}

export function usageCache(read, now = Date.now) {
  let saved = null
  let checked = -Infinity
  let pending
  return async function get(force = false) {
    if (pending) { await pending; return saved }
    const ttl = force ? 15000 : saved?.state === 'ready' ? 300000 : 60000
    if (now() - checked < ttl) return saved
    checked = now()
    pending = Promise.resolve().then(read).then(data => {
      const rates = extractUsage(data)
      saved = { state: rates.codex || rates.claude ? 'ready' : 'missing', rates }
    }).catch(() => {
      saved = { state: 'error', rates: null }
    }).finally(() => { pending = null })
    await pending
    return saved
  }
}
