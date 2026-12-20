// Render the real panel with fixed, synthetic inputs. This never starts a worker.
import { readFileSync, writeFileSync } from 'node:fs'
import { extractUsage } from '../lib/usage.mjs'
import { diskSpace, MiB } from '../lib/metrics.mjs'

const now = Date.UTC(2026, 4, 10, 6, 30)
const minutes = n => now + n * 60000
const quota = (usedPercent, n) => ({usedPercent, resetsAt:minutes(n)})
const provider = {status:'ok', updatedAt:minutes(-3)}
const rates = extractUsage({rateLimits:{
  codex:{...provider,weekly:quota(28,3855),
    extraUsage:{unit:'credits',balance:12450,unlimited:false},
    rateLimitResetCredits:{availableCount:2,nextExpiresAt:minutes(3015)}},
  claude:{...provider,session:quota(57,96),weekly:quota(36,3540),fableWeekly:quota(8,3540),
    extraUsage:{unit:'currency',currencyCode:'USD',enabled:false,spent:0,spendLimit:100}}
}})
const history = [22,18,29,23,33,51,45,66,29,32,22,18,23,29,43,37,41,27,24,34].map((cpu,i)=>({
  at:now-(19-i)*3000, cpu, memory: Math.round(57+i/2+Math.sin(i/2)*3)
}))
history.at(-1).memory = 68
const disk = (free, total) => diskSpace(Math.round(free * 1024), Math.round(total * 1024), MiB)
const data = {
  usageRevision:1, display:{}, localLabel:'Local Mac', aliases:['build-mac','lab'],
  local:{metrics:{cpu:34,used:21.76*1024**3,total:32*1024**3,swap:0.75*1024**3,
    pressure:{level:'normal'},disk:disk(202.1,460.4)},at:now,history},
  remote:{alias:'build-mac',metrics:{cpu:72,used:7.2*1024**3,total:16*1024**3,swap:0,
    pressure:{level:'warning'},disk:disk(95.6,230.1)},at:now,
    history:[25,43,27,62,51,72].map((cpu,i)=>({at:now-(5-i)*11000,cpu,memory:35+2*i}))},
  usage:{state:'ready',rates}
}
const read = file => readFileSync(new URL('../panel/' + file, import.meta.url),'utf8')
const html = read('index.html')
  .replace('<link rel="stylesheet" href="./panel.css">',()=>'<style>'+read('panel.css')+'</style>')
  .replace('<script src="./panel.js"></script>',()=>'<script>\n'+
    'Date.now=()=>'+now+'; const demo='+JSON.stringify(data)+';const sample=demo.remote;'+
    'window.orca={locale:location.hash==="#ja"?"ja":"en",host:{async call(_,p){if(p.key==="sshHosts")demo.aliases=p.value?p.value.split(",").map(s=>s.trim()):[];else demo.display[p.key]=p.value;orca.plugin.show(demo)}},plugin:{on(_,fn){this.show=fn},async request(k,a){if(k==="pick")demo.remote=a.alias?{...sample,alias:a.alias}:null;this.show(demo);return {ok:true}}}};\n'+
    read('panel.js')+'\n</script>')
writeFileSync(process.argv[2],html,{flag:'wx'})
