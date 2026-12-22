import assert from 'node:assert/strict'
import {mkdtempSync, writeFileSync, mkdirSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
const root=mkdtempSync(join(tmpdir(),'dougle-publication-')), stage=join(root,'stage')
mkdirSync(stage)
const text='Original evidence and conditions.\n'
writeFileSync(join(stage,'topic.md'),text)
const files={'topic.md':createHash('sha256').update(text).digest('hex')}
const snapshot=input=>{
 const {claims,removed=[]}=Array.isArray(input)?{claims:input}:input
 return removed.length?{format:'dougle-publication/v1',project:'p',claims,removed,files}:{format:'dougle-publication/v1',project:'p',claims,files}
}
const removalList=removed=>'# Dougle removals\n\n```json\n'+canonical(removed)+'\n```\n'
function canonical(value){
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']'
 if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}'
 return JSON.stringify(value)
}
function stageRemovals(f){
 const removed=Array.isArray(f)?[]:(f.removed??[])
 rmSync(join(stage,'removed.md'),{force:true});delete files['removed.md']
 if(removed.length){const body=removalList(removed);writeFileSync(join(stage,'removed.md'),body);files['removed.md']=createHash('sha256').update(body).digest('hex')}
}
const claim=(statement='confirmed after approval')=>({id:'source-a/C01',scope:'source-a',core:{statement,scope:'source-a',dependencies:[]},dependencies:[],evidence:[{source:'source-a',revision:'v1',locator:'section1',provenance:'observed'}],history:[],alternatives:[],status:'needs_recheck'})
let checks=0
function run(b,l,r,f,expected=null,{skipRemovalFile=false,approved,stale=false}={}){
 if(!skipRemovalFile)stageRemovals(f)
 for(const [name,claims] of Object.entries({b,l,r,f}))writeFileSync(join(root,name),JSON.stringify(snapshot(claims)))
 writeFileSync(join(stage,'publication.md'),'# Dougle publication\n\n```json\n'+JSON.stringify(snapshot(f))+'\n```\n')
 const args=[]
 if(approved){
  const digest=claims=>createHash('sha256').update(JSON.stringify(snapshot(claims))).digest('hex')
  writeFileSync(join(root,'approval.json'),JSON.stringify({approved,local:digest(l),remote:stale?'stale':digest(r)}))
  args.push('--resolve',join(root,'approval.json'))
 }
 const p=spawnSync('perl',[resolve('skills/dougle-publish/scripts/check-publication.pl'),...['b','l','r','f'].map(n=>join(root,n)),stage,...args],{encoding:'utf8'})
 if(expected) {assert.notEqual(p.status,0);assert.ok(p.stderr.includes(expected),p.stderr)}
 let ledger=null
 if(!expected) {assert.equal(p.status,0,p.stderr);ledger=JSON.parse(p.stdout.split('```json\n')[1].split('\n```')[0]);assert.equal(ledger.format,'dougle-publication-ledger/v1')}
 if(!expected){
  writeFileSync(join(stage,'publication-ledger.md'),p.stdout)
  const scan=spawnSync('/bin/sh',[resolve('skills/dougle-publish/scripts/check-sensitive.sh'),stage],{encoding:'utf8'})
  assert.equal(scan.status,0,scan.stdout+scan.stderr)
 }
 checks++
 return ledger
}
const decisionOf=(ledger,id)=>ledger.decisions.find(d=>d.id===id)?.decision
try {
 const c=claim(), changed=claim('confirmed before approval')
 run([], [c], [], [c])
 run([c], [c], [c], [c])
 run([c], [], [], [c])
 run([c], [], [c], [],'missing_claim')
 run([], [c,c], [], [c],'duplicate_id')
 run([c], [changed], [c], [changed],'history_lost')
 changed.history=[c.core]
 run([c], [changed], [c], [changed])
 const other=claim('confirmed only after QA'), conflict=structuredClone(changed)
 conflict.history=[c.core,other.core];conflict.alternatives=[c.core,changed.core,other.core];conflict.status='unresolved'
 run([c],[changed],[other],[conflict])
 run([c],[changed],[other],[changed],'history_lost')
 // A decision must address this exact conflict and survive later merges as history.
 const correction={...conflict,status:'needs_recheck',alternatives:[],history:[...conflict.history]}
 const approved=[{id:c.id,reason:'Checked the current policy',evidence:c.evidence[0]}]
 run([conflict],[correction],[conflict],[correction],'alternative_lost')
 run([conflict],[correction],[conflict],[correction],'resolution_history_missing',{approved})
 correction.history.push({resolution:approved[0].reason,evidence:c.evidence[0],alternatives:conflict.alternatives,conflicts:[]})
 run([conflict],[correction],[conflict],[correction],'resolution_stale',{approved,stale:true})
 run([conflict],[correction],[conflict],[correction],'resolution_evidence_missing',{approved:[{...approved[0],evidence:{}}]})
 assert.equal(decisionOf(run([conflict],[correction],[conflict],[correction],null,{approved}),c.id),'RESOLVE')
 run([correction],[correction],[correction],[correction])
 const cross={...changed,id:'source-a/C02',conflicts:[c.id],status:'unresolved'}
 run([], [cross], [c], [c,cross])
 run([], [cross], [], [cross],'conflict_peer_missing')
 run([c,cross], [c], [c,cross], [c,{...cross,conflicts:[]}],'conflict_link_lost')
 run([], [{...cross,status:'verified'}], [c], [c,cross],'unresolved_mark_missing')
 const lost=structuredClone(c);lost.evidence=[{...c.evidence[0],revision:'v2'}]
 run([c],[lost],[c],[lost],'evidence_lost')
 const dep=structuredClone(c);dep.dependencies=['missing'];dep.core.dependencies=['missing']
 run([],[dep],[],[dep],'dependency_missing')
 const fabricated=structuredClone(c);fabricated.status='verified'
 run([],[c],[],[fabricated],'new_verification_claim')
 const collision=structuredClone(c);collision.scope='b';collision.core.scope='b'
 run([c],[collision],[c],[collision],'identity_scope_collision')
 const ordered=claim();ordered.core.steps=['a','b']
 const reversed=structuredClone(ordered);reversed.core.steps.reverse()
 run([ordered],[reversed],[ordered],[ordered],'history_lost')
 // Local cleanup: explicit removal list is the only deletion instruction.
 const otherClaim=(id,source,statement)=>{const x=claim(statement);x.id=id;x.scope=source;x.core.scope=source;x.evidence=[{source,revision:'v1',locator:'s1',provenance:'observed'}];return x}
 const kept=otherClaim('source-b/C02','source-b','kept on other support')
 const at='2026-12-04T00:00:00Z'
 const rmClaim={id:'source-a/C01',kind:'claim',removed_at:at,reason:'only supporting source deleted'}
 const rmSource={id:'source-a',kind:'source',removed_at:at,reason:'source deleted by the publisher'}
 // 1. Disconnected-only, never published: excluded, and cannot be listed as a removal.
 run([kept],[kept],[kept],[kept])
 run([kept],{claims:[kept],removed:[rmClaim]},[kept],{claims:[kept],removed:[rmClaim]},'untracked_removal')
 // 2. Published then deleted: removed from the package through the removal list.
 const removedLedger=run([c,kept],{claims:[kept],removed:[rmClaim,rmSource]},[c,kept],{claims:[kept],removed:[rmClaim,rmSource]})
 assert.equal(decisionOf(removedLedger,'source-a/C01'),'REMOVE')
 assert.equal(removedLedger.removed.length,2)
 run([c,kept],{claims:[kept],removed:[rmClaim,rmSource]},[c,kept],[kept],'removal_lost')
 run([c,kept],{claims:[kept],removed:[rmClaim]},[c,kept],{claims:[kept],removed:[rmClaim]},'removal_list_mismatch',{skipRemovalFile:true})
 run([c,kept],{claims:[kept],removed:[rmClaim]},[c,kept],{claims:[kept,c],removed:[rmClaim]},'removed_claim_present')
 run([c,kept],{claims:[kept],removed:[{...rmClaim,reason:'deleted from /Users/someone/notes'}]},[c,kept],{claims:[kept],removed:[{...rmClaim,reason:'deleted from /Users/someone/notes'}]},'removal_entry_unsafe')
 // A teammate changed the claim since B: the owner's removal does not delete it.
 const teammate=claim('confirmed after QA approval');teammate.history=[c.core]
 run([c,kept],{claims:[kept],removed:[rmClaim]},[teammate,kept],{claims:[kept],removed:[rmClaim]},'removal_conflicts_change')
 assert.equal(decisionOf(run([c,kept],{claims:[kept],removed:[rmClaim]},[teammate,kept],[teammate,kept]),'source-a/C01'),'KEEP_REMOTE')
 // 3. Claim with other evidence stays current; only the removed source's evidence leaves.
 const both=claim();both.evidence=[...c.evidence,{source:'source-b',revision:'v3',locator:'s9',provenance:'observed'}]
 const remaining=structuredClone(both);remaining.evidence=[both.evidence[1]]
 assert.equal(decisionOf(run([both],{claims:[remaining],removed:[rmSource]},[both],{claims:[remaining],removed:[rmSource]}),'source-a/C01'),'SAME')
 run([both],{claims:[remaining],removed:[rmSource]},[both],{claims:[both],removed:[rmSource]},'removed_source_present')
 run([both],[remaining],[both],[remaining],'evidence_lost')
 // 4. Scoped omission without a removal entry deletes nothing.
 assert.equal(decisionOf(run([c,kept],[kept],[c,kept],[c,kept]),'source-a/C01'),'KEEP_REMOTE')
 run([c,kept],[kept],[c,kept],[kept],'missing_claim')
 // 5. Recipient kept the claim on its own evidence and publishes it again.
 const afterRemoval={claims:[kept],removed:[rmClaim,rmSource]}
 const own=otherClaim('source-a/C01','source-a','confirmed after approval');own.evidence=[{source:'source-r',revision:'r8',locator:'p2',provenance:'observed'}]
 assert.equal(decisionOf(run(afterRemoval,{claims:[kept,own],removed:[rmSource]},afterRemoval,{claims:[kept,own],removed:[rmSource]}),'source-a/C01'),'ADD_LOCAL')
 // 6. Reconnected and re-verified: added back and dropped from the removal list.
 const back=claim();back.evidence=[{source:'source-a',revision:'v2',locator:'section1',provenance:'observed'}]
 assert.equal(decisionOf(run(afterRemoval,[kept,back],afterRemoval,[kept,back]),'source-a/C01'),'ADD_LOCAL')
 run(afterRemoval,[kept],afterRemoval,[kept],'removal_lost')
 stageRemovals([])
 writeFileSync(join(stage,'topic.md'),'tampered')
 run([],[c],[],[c],'package_bytes_mismatch')
 console.log(JSON.stringify({status:'PASS',checks,meaningVerified:false}))
} finally {rmSync(root,{recursive:true})}
