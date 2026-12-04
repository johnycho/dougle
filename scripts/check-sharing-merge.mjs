// Developer verification of the shipped decision table and local Git concurrency.
// Does not execute a host AI, prove semantic matching, or touch a real repository.
import assert from 'node:assert/strict'
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
const text=await readFile(resolve('skills/dougle-publish/references/merge.md'),'utf8')
const tableRows=text.split('\n').filter(l=>/^\| [01] \|/.test(l)).map(l=>l.split('|').slice(1,-1).map(x=>x.trim()))
const rows=tableRows.filter(r=>r.length===7), removalRows=tableRows.filter(r=>r.length===4)
assert.equal(rows.length,12)
assert.equal(removalRows.length,5)
const present=x=>Number(x!==null), eq=(a,b)=>Number(a!==null&&b!==null&&a===b)
function decision(b,l,r) {
 const input=[present(b),present(l),present(r),eq(l,r),eq(l,b),eq(r,b)]
 const matches=rows.filter(row=>input.every((v,i)=>row[i]==='*'||row[i]===String(v)))
 assert.equal(matches.length,1,`exactly one decision for ${JSON.stringify([b,l,r])}`)
 return matches[0][6]
}
const mirror={ADD_LOCAL:'KEEP_REMOTE',KEEP_REMOTE:'ADD_LOCAL',KEEP_LOCAL:'KEEP_REMOTE',LOCAL_CHANGE:'REMOTE_CHANGE',REMOTE_CHANGE:'LOCAL_CHANGE'}
let cases=0
for(const b of [null,'07:00','08:00','09:00'])for(const l of [null,'07:00','08:00','09:00'])for(const r of [null,'07:00','08:00','09:00']) {
 const action=decision(b,l,r);cases++
 if(l!==null&&r!==null) {
  if(l===r)assert.equal(action,'SAME')
  else if(b===l)assert.equal(action,'REMOTE_CHANGE')
  else if(b===r)assert.equal(action,'LOCAL_CHANGE')
  else assert.equal(action,'CONFLICT','different simultaneous changes must retain alternatives')
 } else if(l===null&&r===null)assert.equal(action,b===null?'NO_CHANGE':'RETAIN_BASE')
 else assert(['ADD_LOCAL','KEEP_LOCAL','KEEP_REMOTE'].includes(action),'omission must not delete survivor')
 if(l!==null&&r!==null) assert.equal(decision(b,r,l),mirror[action]??action,'no author-role winner')
 assert.equal(decision(b,l,r),action,'repeat input has same decision')
}
// Explicit removal list: B present, other side present, other side unchanged since B.
function removal(b,other) {
 const input=[present(b),present(other),Number(b!==null&&other!==null&&other===b)]
 const matches=removalRows.filter(row=>input.every((v,i)=>row[i]==='*'||row[i]===String(v)))
 assert.equal(matches.length,1,`exactly one removal decision for ${JSON.stringify([b,other])}`)
 return matches[0][3]
}
let removalCases=0
for(const b of [null,'07:00','08:00'])for(const other of [null,'07:00','08:00']) {
 const action=removal(b,other);removalCases++
 if(other===null)assert.equal(action,b===null?'RECORD_REMOVAL':'REMOVE')
 else if(b!==null&&other===b)assert.equal(action,'REMOVE','unchanged imported-only copy is removed')
 else assert.equal(action,'KEEP_OTHER','own evidence, corrections and concurrent changes survive a removal')
}
// Omission without a removal entry never deletes: survivors keep their claim.
for(const [b,l,r] of [['07:00',null,'07:00'],['07:00','07:00',null],[null,null,'07:00']])
 assert(['KEEP_REMOTE','KEEP_LOCAL'].includes(decision(b,l,r)),'scoped omission is not a deletion')
// Sharing export table for claims citing removed or disconnected sources.
const sharing=await readFile(resolve('skills/dougle-publish/references/sharing.md'),'utf8')
const exportRows=sharing.split('\n').filter(l=>/^\| [01*] \| [01*] \| [01*] \| [A-Z_]+ \|$/.test(l)).map(l=>l.split('|').slice(1,-1).map(x=>x.trim()))
assert.equal(exportRows.length,4)
const expectedExport={'000':'EXCLUDE','010':'EXCLUDE','100':'EXCLUDE','110':'REMOVE'}
let exportCases=0
for(const published of [0,1])for(const note of [0,1])for(const otherSupport of [0,1]) {
 const matches=exportRows.filter(row=>[published,note,otherSupport].every((v,i)=>row[i]==='*'||row[i]===String(v)))
 assert.equal(matches.length,1,`exactly one export action for ${published}${note}${otherSupport}`)
 assert.equal(matches[0][3],otherSupport?'CURRENT_WITHOUT_REMOVED':expectedExport[`${published}${note}${otherSupport}`])
 exportCases++
}
const root=await mkdtemp(join(tmpdir(),'dougle-merge-'))
function git(cwd,args,ok=true) {
 const out=spawnSync('git',['-c','core.hooksPath=/dev/null','-c','user.name=Fixture','-c','user.email=fixture@example.test',...args],{cwd,encoding:'utf8',env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0'}})
 if(ok)assert.equal(out.status,0,out.stderr)
 return out
}
let transportChecks=0
try {
 git(root,['init','--bare','remote.git']);git(root,['init','-b','main','a'])
 const a=join(root,'a'),b=join(root,'b'),remote=join(root,'remote.git')
 await writeFile(join(a,'base.md'),'Stable domain baseline.\n');git(a,['add','base.md']);git(a,['commit','-m','base']);git(a,['remote','add','origin',remote]);git(a,['push','origin','HEAD:refs/heads/dougle-knowledge'])
 git(root,['clone','--branch','dougle-knowledge',remote,'b'])
 await writeFile(join(a,'a.md'),'Sender observation.\n');git(a,['add','a.md']);git(a,['commit','-m','author-a'])
 await writeFile(join(b,'b.md'),'Recipient observation.\n');git(b,['add','b.md']);git(b,['commit','-m','author-b'])
 git(a,['push','origin','HEAD:refs/heads/dougle-knowledge'])
 assert.notEqual(git(b,['push','origin','HEAD:refs/heads/dougle-knowledge'],false).status,0);transportChecks++
 assert.equal(git(remote,['show','dougle-knowledge:a.md']).stdout,'Sender observation.\n');transportChecks++
 assert.notEqual(git(remote,['show','dougle-knowledge:b.md'],false).status,0);transportChecks++
 git(b,['fetch','origin','dougle-knowledge']);git(b,['reset','--hard','FETCH_HEAD']) // isolated synthetic checkout only
 await writeFile(join(b,'b.md'),'Recipient observation.\n');git(b,['add','b.md']);git(b,['commit','-m','reconciled-b']);git(b,['push','origin','HEAD:refs/heads/dougle-knowledge'])
 assert.equal(git(remote,['show','dougle-knowledge:a.md']).stdout,'Sender observation.\n');transportChecks++
 assert.equal(git(remote,['show','dougle-knowledge:b.md']).stdout,'Recipient observation.\n');transportChecks++
 assert.equal(git(b,['status','--porcelain']).stdout,'');transportChecks++
} finally {await rm(root,{recursive:true,force:true})}
console.log(JSON.stringify({status:'PASS',decisionTableAssignments:cases,removalDecisionAssignments:removalCases,exportActionAssignments:exportCases,localGitTransportChecks:transportChecks,hostAiMergeEvaluation:false}))
