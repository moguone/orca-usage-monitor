import test from 'node:test'
import assert from 'node:assert/strict'
import { parseProbe, parseAliases, sshArgs, probe } from '../lib/ssh.mjs'

test('only explicit SSH aliases, never flags, destinations with passwords or shell syntax', () => {
  assert.deepEqual(parseAliases(''),[])
  assert.deepEqual(parseAliases('build-mac, lab_2,host.example.com,lab_2'),['build-mac','lab_2','host.example.com'])
  for (const bad of ['-p22','bob@server','host:22','a b','x;id','a|b','q\nid', '$(id)', 'a/b', '*']) {
    assert.equal(parseAliases(bad),null)
    assert.throws(()=>sshArgs(bad))
  }
  assert.equal(parseAliases('alias,'.repeat(12)+'other,'),null)
  assert.equal(parseAliases('a'.repeat(129)),null)
  assert.equal(parseAliases(Array.from({length:13},(_,i)=>'a'+i).join(',')),null)
})

test('ssh uses fixed non-interactive options and a separate positional destination', () => {
  const args=sshArgs('build-mac')
  assert.deepEqual(args.slice(-3),['--','build-mac','/bin/sh -s'])
  for(const option of ['-a','-T','-x','BatchMode=yes','StrictHostKeyChecking=yes','UpdateHostKeys=no','ClearAllForwardings=yes']) {
    assert.ok(args.includes(option))
  }
  assert.ok(!probe.includes('build-mac'))
})

test('Darwin sample uses CPU idle and the same VM formula as local measurements', () => {
  const out = [
    'banner', 'UM1 Darwin', 'CPU usage: 5.35% user, 4.65% sys, 90.00% idle',
    'RAM 1048576', 'Mach Virtual Memory Statistics: (page size of 4096 bytes)',
    'Pages wired down: 42.', 'Pages purgeable:  7.', 'Anonymous pages:  81.',
    'Pages occupied by compressor:  12.', 'total = 1.00G used = 0.00M free = 1.00G', 'UM1 end'
  ].join('\n')
  assert.deepEqual(parseProbe(out),{metrics:{cpu:10,total:1048576,used:524288,swap:0}})
})

test('Linux sample excludes guest counters and uses MemAvailable and SwapFree', () => {
  const out = [
    'UM1 Linux','cpu  10 0 2 80 5 0 0 0 1 0', 'cpu  20 0 17 150 10 0 0 0 10 0',
    'MemTotal:  1024 kB','MemAvailable:  768 kB','SwapTotal:  512 kB','SwapFree:  128 kB','UM1 end'
  ].join('\n')
  assert.deepEqual(parseProbe(out),{metrics:{cpu:25,total:1048576,used:262144,swap:393216}})
})

test('unavailable and incomplete measurements cannot become zeros', () => {
  for (const input of ['', 'UM1 Darwin\nRAM 8000\nUM1 end', 'UM1 Linux\ncpu 0 0 0 0\nUM1 end']) {
    assert.equal(parseProbe(input).error,'format')
  }
  assert.equal(parseProbe('UM1 unsupported\nUM1 end').error,'unsupported')
})
