import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCodex, systemCodex } from '../lib/codex.mjs'
import { extractUsage } from '../lib/usage.mjs'

test('system probe requires an explicit system selection and unavailable data', () => {
  const s = {codex:{activeAccountId:null},rateLimits:{codex:{status:'unavailable'}}}
  assert.equal(systemCodex(s), true)
  assert.equal(systemCodex({}),false)
  assert.equal(systemCodex({...s,codex:{activeAccountId:'managed'}}),false)
  assert.equal(systemCodex({...s,codex:{activeAccountId:null,activeAccountIdsByRuntime:{host:'managed'}}}),false)
  assert.equal(systemCodex({...s,rateLimits:{codexTarget:{runtime:'wsl'}}}),false)
  for(const status of ['ok','fetching','error','idle']) {
    assert.equal(systemCodex({...s,rateLimits:{codex:{status}}}),false)
  }
})

test('weekly-only bucket, string credits and capped reset details', () => {
  const sample = parseCodex({
    rateLimitsByLimitId:{codex:{
      primary:{windowDurationMins:10080,usedPercent:35,resetsAt:1800000000},
      credits:{balance:'342.75',hasCredits:true,unlimited:false}
    }},
    rateLimitResetCredits:{availableCount:8,credits:[
      {status:'spent',expiresAt:1780001000},
      {status:'available',expiresAt:1780002000,id:'unused'},
      {status:'available',expiresAt:1780001500}
    ]}
  },1780000000000)
  assert.equal(sample.weekly.resetsAt,1800000000000)
  assert.equal(sample.session,null)
  assert.equal(sample.extraUsage.balance,342.75)
  assert.equal(sample.rateLimitResetCredits.availableCount,8)
  assert.equal(sample.rateLimitResetCredits.nextExpiresAt,1780001500000)
  const output = extractUsage({rateLimits:{codex:{...sample,fromSystemCli:true}}})
  assert.equal(output.codex.fromSystemCli,true)
  assert.ok(!JSON.stringify(output).includes('unused'))
})

test('unknown windows are not relabeled, zero balance and millisecond dates survive', () => {
  const sample = parseCodex({rateLimits:{
    primary:{windowDurationMins:15,usedPercent:18},
    secondary:{windowDurationMins:300,usedPercent:0,resetsAt:1800000000000},
    credits:{hasCredits:true,balance:'0'}
  },rateLimitResetCredits:{availableCount:0,credits:null}})
  assert.equal(sample.extraUsage.balance,0)
  assert.equal(sample.weekly,null)
  assert.equal(sample.session.resetsAt,1800000000000)
  assert.equal(sample.rateLimitResetCredits.availableCount,0)
  assert.equal(parseCodex({rateLimits:{limitId:'other',credits:{hasCredits:true,balance:80}}}),null)
})
