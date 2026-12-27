import assert from 'node:assert/strict'
import {mkdtempSync, writeFileSync, mkdirSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
const root=mkdtempSync(join(tmpdir(),'dougle-publication-')), stage=join(root,'stage')
mkdirSync(stage)
const binding=join(root,'.dougle/sharing/team')
mkdirSync(binding,{recursive:true})
writeFileSync(join(binding,'binding.md'),'- Repository: github.com/org/team\n- Branch: main\n- Package path: knowledge/p/\n')
const selection=join(root,'removals.json')
const pending=items=>writeFileSync(join(binding,'removals.md'),items.map(({id,kind},i)=>
 `## R-clean-${i}\n- ID: ${id}\n- Kind: ${kind}\n- State: pending\n`).join(''))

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
// Exercise the offline entry point with a complete, byte-pinned package.
// No network, credentials or existing user store are used by these tests.
function offlineChecks() {
 const bin=resolve('skills/dougle-publish/scripts')
 const sha=s=>createHash('sha256').update(s).digest('hex')
 const env={PATH:'/usr/bin:/bin',HOME:root}
 const parent='a'.repeat(40)
 const id='alpha/C05'
 const oldBody='- 기존 설명\n  - 세부 조건\n\n- 추가 근거 S002'
 const newBody=oldBody.replace('기존','변경')
 const intro='# Topic\nSources: [S001](../sources/S001.md)\n\n'
 const title='### C05 업무 (reported: S001)\n'
 const section=value=>intro+title+value+'\n\n### C050 other\n- unrelated\n'
 const remote={'manifest.md':'# Original manifest\n','sources/S001.md':'document one\n','sources/S002.md':'document two\n',
  'topics/alpha.md':section(oldBody),'topics/beta.md':section(oldBody)}
 const make=(key,statement,sources)=>({...claim(statement),id:key,evidence:sources.map(source=>({...claim().evidence[0],source}))})
 const sources=['S001','S002']
 const old=make(id,oldBody,sources)
 const other=make('beta/C05',oldBody,sources)
 const changed={...make(id,newBody,sources),history:[old.core]}
 const files=data=>Object.fromEntries(Object.entries(data).map(([key,bytes])=>[key,sha(bytes)]))
 const snap=(data,claims)=>({...snapshot(claims),files:files(data)})
 const cmd=(file,args,input)=>spawnSync('/usr/bin/perl',[join(bin,file),...args],{input,env,encoding:'utf8'})
 function attempt(expected,edit=()=>{}) {
  const dir=mkdtempSync(join(root,'case-'))
  const candidate={...remote,'topics/alpha.md':section(newBody)}
  const test=structuredClone({prior:remote,candidate,old,changed,other})
  edit(test)
  const {prior,candidate:content,old:r,changed:f,other:peer}=test
  const write=(directory,data)=>{
   for(const [path,value] of Object.entries(data)){
    const file=join(dir,directory,path)
    mkdirSync(join(file,'..'),{recursive:true})
    writeFileSync(file,value)
   }
  }
  const R=snap(prior,[r,peer]),L=snap(content,[f]),F=snap(content,[f,peer])
  const paths=[R,L,R,F].map((d,i)=>{
   const file=join(dir,'BLRF'[i]+'.json')
   writeFileSync(file,JSON.stringify(d))
   return file
  })
  if(!test.absent)write('remote',{...prior,...test.extra})
  write('stage',{...content,'publication.md':'# Dougle publication\n\n```json\n'+JSON.stringify(F)+'\n```\n'})
  const target=join(dir,'stage')
  const args=[]
  if(test.proposal){
   const proposal={remote:sha(JSON.stringify(R)),local:sha(JSON.stringify(L)),proposed:[test.proposal]}
   write('',{'proposal.json':JSON.stringify(proposal)})
   args.push('--propose',join(dir,'proposal.json'))
  }
  const ledger=cmd('check-publication.pl',[...paths,target,...args])
  assert.equal(ledger.status,0,ledger.stderr)
  write('stage',{'publication-ledger.md':ledger.stdout})
  const scan=spawnSync('/bin/sh',[join(bin,'check-sensitive.sh'),target],{encoding:'utf8',env})
  assert.equal(scan.status,0,scan.stdout+scan.stderr)
  const fp=JSON.parse(cmd('publish.pl',['--fingerprints',paths[1]]).stdout)
  const scope={package:'knowledge/p',remote_commit:parent,add:[{id,kind:'claim',sha256:fp[id]}],remove:[]}
  const spec={parent,directory:dir,reviewed:true,packageDigest:JSON.parse(scan.stdout).packageDigest}
  if(test.proposal)scope.add[0].change='resolution'
  for(const options of [{preflight:true},{}]){
   const error=test.proposal&&!options.preflight?'invalid_file':expected
   const result=cmd('publish.pl',['--check'],JSON.stringify({scope:{...scope,...options},spec}))
   if(error){
    assert.notEqual(result.status,0)
    assert.ok(result.stderr.includes('publication: '+error+'\n'),result.stderr)
    if(error.startsWith('legacy_')) assert.ok(result.stderr.includes('publication_item: '+id+'\n'))
    assert.ok(!result.stderr.includes('세부 조건'))
   } else {
    assert.equal(result.status,0,result.stderr)
    assert.equal(JSON.parse(result.stdout).status,'checked')
   }
   checks++
  }
 }
 attempt(null)
 attempt(null,t=>{
  t.old.status='unresolved'
  t.old.alternatives=[t.old.core]
  t.proposal={id,reason:'원본 대조',evidence:t.changed.evidence[0]}
  t.changed.history.push({resolution:t.proposal.reason,evidence:t.proposal.evidence,alternatives:t.old.alternatives,conflicts:[]})
 })
 attempt('remote_snapshot_missing',t=>{t.absent=true})
 attempt('remote_hash_mismatch',t=>{t.extra={'topics/beta.md':'different bytes'}})
 attempt('remote_record_mismatch',t=>{t.extra={'publication.md':'# Dougle publication\n\n```json\n{}\n```\n'}})
 attempt('unrelated_topic',t=>{t.candidate['topics/beta.md']=section(newBody)})
 attempt('unrelated_topic',t=>{t.candidate['topics/alpha.md']+='unselected\n'})
 attempt('unrelated_topic',t=>{t.candidate['topics/alpha.md']=section(newBody).replace('업무','다른 제목')})
 attempt('unrelated_topic',t=>{t.candidate['topics/alpha.md']=section(newBody).replace('C05 ','C050 ')})
 attempt('duplicate_section',t=>{t.candidate['topics/alpha.md']+=title+newBody+'\n'})
 attempt('duplicate_section',t=>{t.prior['topics/alpha.md']+='### C05\tother\n- unrelated\n'})
 attempt('legacy_statement',t=>{t.prior['topics/alpha.md']=section(oldBody+' trailing')})
 attempt('legacy_statement',t=>{t.candidate['topics/alpha.md']=section(newBody.replace('  -',' -'))})
 attempt('legacy_evidence',t=>{t.prior['topics/alpha.md']=section(oldBody).replace('reported: S001','reported: S003')})
 attempt('legacy_evidence',t=>{delete t.prior['sources/S002.md'];delete t.candidate['sources/S002.md']})
 attempt('unrelated_topic',t=>{t.candidate['topics/alpha.md']=intro+'## '+id+'\n'+newBody+'\n\n### C050 other\n- unrelated\n'})
 function single(t,body,heading='### C05 판정 (observed)\n',header=intro){
  t.old=make(id,body,['S001'])
  t.changed={...make(id,body+' 변경',['S001']),history:[t.old.core]}
  t.prior['topics/alpha.md']=header+heading+body+'\n'
  t.candidate['topics/alpha.md']=header+heading+body+' 변경\n'
 }
 attempt(null,t=>single(t,'한 문장'))
 attempt(null,t=>single(t,'- 첫 항목\n- 둘째 항목'))
 attempt('legacy_evidence',t=>single(t,'한 문장',undefined,intro.trim()+' [S002](../sources/S002.md)\n'))
 attempt('legacy_format',t=>single(t,'각각 독립된 문장\n\n다른 문단'))
 attempt('legacy_format',t=>single(t,'- [other/C03] 독립 문단'))
 attempt(null,t=>{
  single(t,'문장')
  for(const data of [t.prior,t.candidate]) data['topics/alpha.md']=data['topics/alpha.md'].replace('\n문장','\nStatement: 문장')+'Evidence: [S001](../sources/S001.md)\n'
 })
}

let checks=0
function run(b,l,r,f,expected=null,{skipRemovalFile=false,approved,proposal=false,stale=false,selected,questions,only=false}={}){
 if(!skipRemovalFile)stageRemovals(f)
 for(const [name,claims] of Object.entries({b,l,r,f}))writeFileSync(join(root,name),JSON.stringify(snapshot(claims)))
 writeFileSync(join(stage,'publication.md'),'# Dougle publication\n\n```json\n'+JSON.stringify(snapshot(f))+'\n```\n')
 const args=[]
 if(approved){
  const digest=claims=>createHash('sha256').update(JSON.stringify(snapshot(claims))).digest('hex')
  writeFileSync(join(root,'approval.json'),JSON.stringify({[proposal?'proposed':'approved']:approved,local:digest(l),remote:stale?'stale':digest(r)}))
  args.push(proposal?'--propose':'--resolve',join(root,'approval.json'))
 }
 const remove=selected??(l.removed||[]).filter(i=>!(r.removed||[]).some(e=>e.id===i.id && e.kind===i.kind))
 if(remove.length){
  writeFileSync(selection,JSON.stringify({repository:'org/team',branch:'main',package:'knowledge/p',remove,only}))
  args.push('--removals',selection)
 }
 if(questions)args.push('--questions',...questions)
 const p=spawnSync('perl',[resolve('skills/dougle-publish/scripts/check-publication.pl'),...['b','l','r','f'].map(n=>join(root,n)),stage,...args],{encoding:'utf8',env:{...process.env,HOME:root}})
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
 offlineChecks()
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
 assert.equal(decisionOf(run([conflict],[correction],[conflict],[correction],null,{approved,proposal:true}),c.id),'PROPOSE_RESOLUTION')
 run([conflict],[correction],[conflict],[correction],'resolution_stale',{approved,proposal:true,stale:true})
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
 pending([rmSource,rmClaim])
 // 1. Disconnected-only, never published: excluded, and cannot be listed as a removal.
 run([kept],[kept],[kept],[kept])
 run([kept],{claims:[kept],removed:[rmClaim]},[kept],{claims:[kept],removed:[rmClaim]},'untracked_removal')
 // 2. Published then deleted: removed from the package through the removal list.
 const removedLedger=run([c,kept],{claims:[kept],removed:[rmClaim,rmSource]},[c,kept],{claims:[kept],removed:[rmClaim,rmSource]})
 assert.equal(decisionOf(removedLedger,'source-a/C01'),'REMOVE')
 assert.equal(removedLedger.removed.length,2)
 run([c,kept],{claims:[kept],removed:[rmClaim,rmSource]},[c,kept],[kept],'removal_selection')
 run([c,kept],{claims:[kept],removed:[rmClaim]},[c,kept],{claims:[kept],removed:[rmClaim]},'removal_list_mismatch',{skipRemovalFile:true})
 run([c,kept],{claims:[kept],removed:[rmClaim]},[c,kept],{claims:[kept,c],removed:[rmClaim]},'removed_claim_present')
 run([c,kept],{claims:[kept],removed:[{...rmClaim,reason:'deleted from /Users/someone/notes'}]},[c,kept],{claims:[kept],removed:[{...rmClaim,reason:'deleted from /Users/someone/notes'}]},'removal_entry_unsafe')
 // A teammate changed the claim since B: the owner's removal does not delete it.
 const teammate=claim('confirmed after QA approval');teammate.history=[c.core]
 run([c,kept],{claims:[kept],removed:[rmClaim]},[teammate,kept],{claims:[kept],removed:[rmClaim]},'removal_conflicts_change')
 assert.equal(decisionOf(run([c,kept],[kept],[teammate,kept],[teammate,kept]),'source-a/C01'),'KEEP_REMOTE')
 // 3. Claim with other evidence stays current; only the removed source's evidence leaves.
 const both=claim();both.evidence=[...c.evidence,{source:'source-b',revision:'v3',locator:'s9',provenance:'observed'}]
 const remaining=structuredClone(both);remaining.evidence=[both.evidence[1]]
 assert.equal(decisionOf(run([both],{claims:[remaining],removed:[rmSource]},[both],{claims:[remaining],removed:[rmSource]}),'source-a/C01'),'SAME')
 run([both],{claims:[remaining],removed:[rmSource]},[both],{claims:[both],removed:[rmSource]},'removed_source_present')
 run([both],[remaining],[both],[remaining],'evidence_lost')
 // 4. Scoped omission without a removal entry deletes nothing.
 assert.equal(decisionOf(run([c,kept],[kept],[c,kept],[c,kept]),'source-a/C01'),'KEEP_REMOTE')
 run([c,kept],[kept],[c,kept],[kept],'missing_claim')
 const selectedClaim=otherClaim('S002/C02','S002','kept on other support')
 // Deletions do not widen the question selection, even after the last question is gone.
 const q={reviewed:true,scope:'shipping',intent:'status',case:'general',question:'When is it ready?',
  answer:'After approval.',claims:[selectedClaim.id],sources:['S002']}
 mkdirSync(join(root,'.dougle/sources'))
 writeFileSync(join(root,'.dougle/sources/S002.md'),'State: read\n')
 const saved=spawnSync('perl',[resolve('skills/dougle-ask/assets/materials.pl'),'record'],
  {input:JSON.stringify(q),env:{...process.env,HOME:root},encoding:'utf8'})
 assert.equal(saved.status,0,saved.stderr)
 const questions=[JSON.parse(saved.stdout).ref]
 const del={claims:[],removed:[rmSource,rmClaim]}, mixed={...del,claims:[selectedClaim]}
 const restored={claims:[],removed:[{...rmClaim,id:selectedClaim.id,reason:'prior removal'}]}
 run(restored,[selectedClaim],restored,[selectedClaim],null,{questions})
 run(restored,[],restored,[],'question_removal',{questions})
 run([conflict],[selectedClaim],[correction],[correction,selectedClaim],null,{questions})
 const bogus={...correction,history:conflict.history}
 run([conflict],[selectedClaim],[bogus],[bogus,selectedClaim],'alternative_lost',{questions})
 writeFileSync(join(binding,'binding.md'),'- State: removed\n',{flag:'a'})
 run([c],mixed,[c],mixed,'removal_binding',{questions})
 writeFileSync(join(binding,'binding.md'),'- Repository: github.com/org/team\n- Branch: main\n- Package path: knowledge/p/\n')
 run([c],mixed,[c],mixed,null,{questions})
 run([c,selectedClaim],del,[c,selectedClaim],mixed,null,{only:true})
 run([c],mixed,[c],mixed,'removal_only',{only:true})
 run([c],mixed,[c],mixed,'removal_selection',{questions,selected:[]})
 run([c],mixed,[c],mixed,'removal_selection',{questions,selected:[rmClaim]})
 run([c],del,[c],{...del,claims:[selectedClaim]},'question_remote_scope',{only:true})
 run([both],{claims:[],removed:[rmSource]},[both],{claims:[remaining],removed:[rmSource]},null,{questions})
 run([both],{claims:[],removed:[rmSource]},[{...both,history:[c.core]}],
     {claims:[remaining],removed:[rmSource]},'removal_conflicts_change',{questions})
 pending([rmClaim])
 run([c],mixed,[c],mixed,'removal_not_pending',{questions})
 pending([rmSource,rmClaim])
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
