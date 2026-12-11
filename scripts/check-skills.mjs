// Developer packaging checks only. Not shipped or needed by skill users.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile, readdir, stat} from 'node:fs/promises'
import {resolve, dirname} from 'node:path'
const root = resolve(import.meta.dirname, '..')
let checks = 0
function check(value, message) { assert.ok(value, message); checks++ }
const json = async path => JSON.parse(await readFile(resolve(root,path),'utf8'))
const market = await json('.claude-plugin/marketplace.json')
check(market.plugins.length === 1 && market.plugins[0].source === './plugins/dougle', 'marketplace source')
for (const host of ['claude','codex']) {
  const p = await json(`plugins/dougle/.${host}-plugin/plugin.json`)
  check(p.name === 'dougle' && p.version === '0.8.66', `${host} manifest`)
}
// Local development leftovers (installed packages, Python caches, virtual environments) are ignored by git and are
// never part of a skill, in skills/ or in the plugin copy.
const LOCAL_ONLY=new Set(['node_modules','__pycache__','.venv','.pytest_cache','.ruff_cache','uv.lock','.DS_Store'])
async function files(dir) {
 const out=[]
 for (const item of await readdir(dir,{withFileTypes:true})) {
  if(LOCAL_ONLY.has(item.name)) continue
  const p=resolve(dir,item.name)
  check(!item.isSymbolicLink(),`no link ${p}`)
  if(item.isDirectory()) out.push(...await files(p)); else out.push(p)
 }
 return out
}
for (const name of ['dougle-connect','dougle-ask','dougle-publish','dougle-fetch','dougle-remove','dougle-schedule','dougle-bot','dougle-gui','dougle-magazine','i-have-adhd','plain-language']) {
 const dir=resolve(root,'skills',name)
 const all=await files(dir)
 check(all.length===(name==='dougle-gui'?94:name==='dougle-magazine'?8:name==='dougle-bot'?8:name==='dougle-schedule'?5:['i-have-adhd','plain-language'].includes(name)?2:name==='dougle-ask'?9:name==='dougle-publish'?15:['dougle-fetch','dougle-remove'].includes(name)?9:7),'only declared Markdown skill resources')
 for(const p of all) {
  const isPublishScanner = name==='dougle-publish' && ['scripts/check-publication.pl','scripts/check-sensitive.sh','scripts/check-sensitive-fast.pl','scripts/sensitive-rules.awk'].includes(p.slice(dir.length+1))
  const isBotResource = name==='dougle-bot' && ['scripts/bot.sh','assets/slack-manifest.yaml','assets/requirements.txt','assets/runtime.sha256','assets/dougle_bot-0.1.28-py3-none-any.whl'].includes(p.slice(dir.length+1))
  // The GUI keeps its runtime (assets), its built page (static: app.js and app.css are the build output of web/),
  // the React source with its lock file and tests (web/), and the Python tests and settings in the skill folder.
  const isGuiResource = name==='dougle-gui' && /^(scripts\/gui\.sh|pyproject\.toml|assets\/dougle_gui\/(\w+\.py|static\/(app\.js|app\.css|index\.html|theme\.js|favicon\.png))|tests\/\w+\.py|web\/(package\.json|package-lock\.json|tsconfig\.json|vite\.config\.ts|src\/([\w-]+\/)?[\w.-]+\.(tsx?|css)))$/.test(p.slice(dir.length+1))
  check(p.endsWith('.md') || isPublishScanner || isBotResource || isGuiResource,'only declared skill resources and optional bot and GUI runtimes')
  // Every file, text or binary (wheel, icon, built GUI bundle), is compared byte for byte with the plugin copy.
  const relative=p.slice(resolve(root,'skills').length+1)
  const bytes=await readFile(p)
  check(bytes.equals(await readFile(resolve(root,'plugins/dougle/skills',relative))),'plugin copy current (bytes identical)')
  if(p.endsWith('.whl') || p.endsWith('.png')) continue
  const text=bytes.toString('utf8')
  for(const match of (p.endsWith('.md') ? text : '').matchAll(/\]\(([^)]+)\)/g)) {
   if(match[1].includes('://') || match[1].startsWith('#')) continue
   check((await stat(resolve(dirname(p),decodeURIComponent(match[1].split('#')[0])))).isFile(),'reference resolves')
  }
 }
 const skill=await readFile(resolve(dir,'SKILL.md'),'utf8')
 check(skill.startsWith(`---\nname: ${name}\ndescription: `),'skill metadata')
}
check(await readFile(resolve(root,'skills/dougle-connect/references/organization.md'),'utf8')===await readFile(resolve(root,'skills/dougle-ask/references/organization.md'),'utf8'),'shared protocol')
for (const name of ['dougle-publish','dougle-fetch','dougle-remove','dougle-magazine']) check(await readFile(resolve(root,'skills/dougle-connect/references/organization.md'),'utf8')===await readFile(resolve(root,`skills/${name}/references/organization.md`),'utf8'),'shared organization')
for (const name of ['dougle-fetch','dougle-remove']) check(await readFile(resolve(root,'skills/dougle-publish/references/sharing.md'),'utf8')===await readFile(resolve(root,`skills/${name}/references/sharing.md`),'utf8'),'shared merge protocol')
for (const [file, expected] of [
 ['i-have-adhd.md','88955c019bbb1419ff4b49dbb1f80a867467de6233d7865af2e06a7d7b76c7d3'],
 ['i-have-adhd-LICENSE.md','8acbb618089b738404f76ac60fca1aaa995d9a87995eddf95f0b777acd7f7d2c']
]) {
 const bytes=await readFile(resolve(root,'skills/dougle-ask/references',file))
 check(createHash('sha256').update(bytes).digest('hex')===expected, 'pinned upstream guide/license bytes')
}
for (const resource of ['store.md','retrieval.md','records.md','freshness.md','operations.md']) {
 const canonical=await readFile(resolve(root,'skills/dougle-ask/references',resource),'utf8')
 for (const name of ['connect','publish','fetch','remove','magazine']) check(canonical===await readFile(resolve(root,`skills/dougle-${name}/references`,resource),'utf8'),'shared detail identical')
}
const plain=await readFile(resolve(root,'skills/plain-language/SKILL.md'),'utf8')
check(plain.includes('user-invocable: false'),'plain-language hidden from user commands')
check(!plain.includes('disable-model-invocation:'),'plain-language model callable')
for (const name of ['dougle-fetch','dougle-remove']) check(await readFile(resolve(root,'skills/dougle-publish/references/merge.md'),'utf8')===await readFile(resolve(root,`skills/${name}/references/merge.md`),'utf8'),'shared ordered merge rules')
const companion=await readFile(resolve(root,'skills/i-have-adhd/SKILL.md'),'utf8')
check(!companion.includes('disable-model-invocation:'),'companion model invocation enabled')
check(companion.includes('user-invocable: false'),'companion hidden from Claude user commands')
check(await readFile(resolve(root,'skills/i-have-adhd/LICENSE.md'),'utf8')===await readFile(resolve(root,'skills/dougle-ask/references/i-have-adhd-LICENSE.md'),'utf8'),'companion license retained')
// The magazine's issue contract is read by an outside converter: its required parts stay in the skill's documents.
const issueFormat=await readFile(resolve(root,'skills/dougle-magazine/references/issue.md'),'utf8')
for (const rule of ['<!doctype html>','<article>','<p class="lead">','<figure class="diagram">','foreignObject','<section class="sources">','## Screens and server','## Integration specs','## Development view','## Verification','"verified":{"checked":42,"removed":3}','<pre><code>','가상 값','<section class="walkthrough">','data:image/png;base64','data:image/jpeg;base64','index.json.tmp','"version":1','## Reader and tone','## Figures','### Section ids and links','## Sources file','## File name','No `<section class="sources">`','id="sN"','[A-Za-z][A-Za-z0-9_-]*','.sources.json','<date>_<주제>.html','wc -c','36 KB','해석입니다','same invented values','"state":"draft"','`"draft"` or `"published"`','"publish":"external"','### Say why, without citing','- **Reasons:**','- **Writing rules, item by item:**','from the first number to the last','never replaces this judgment pass','The writing-rules pass ran','- **Tables on a phone:**','on a 360px screen no cell wraps word by word','class="num"','@media (max-width:640px)','th.num,td.num{min-width:0;white-space:nowrap}','Every table reads on a 360px screen']) check(issueFormat.includes(rule),`magazine issue contract: ${rule}`)
// The page itself shows no sources: the contract must not ask for a sources section any more.
check(!/sources section`?\s+as the last part|`<section class="sources"><h2>출처/.test(issueFormat),'magazine issue keeps sources out of the page')
const magazineSkill=await readFile(resolve(root,'skills/dougle-magazine/SKILL.md'),'utf8')
for (const rule of ['references/issue.md#screens-and-server','references/issue.md#integration-specs','references/issue.md#verification','**Dougle path only.**','"verified":{"checked":N,"removed":M}','references/issue.md#development-view','style_source_unavailable','no_new_topic','"existing":true','mv <store>/magazine/index.json.tmp <store>/magazine/index.json','references/issue.md#reader-and-tone','references/issue.md#sources-file','references/issue.md#file-name','id="sN"','<date>_<주제>.sources.json','해석입니다','wc -c','`publish`','"state":"draft"','Then run the writing-rules check','from the first number to the last','does not replace this judgment','the reason for every explanation written in the text','tables that read on a 360px phone screen','phone `@media` rule']) check(magazineSkill.includes(rule),`magazine skill step: ${rule}`)
// The writing rules come from the configured style sources only: the skill keeps no list of its own.
check(!issueFormat.includes('### Reading flow') && !magazineSkill.includes('reading-flow'),'magazine wording rules live in the style sources')
const expected=['dougle-connect','dougle-ask','dougle-publish','dougle-fetch','dougle-remove','dougle-schedule','dougle-bot','dougle-gui','dougle-magazine','i-have-adhd','plain-language'].sort()
for(const base of ['skills','plugins/dougle/skills']) check(JSON.stringify((await readdir(resolve(root,base))).sort())===JSON.stringify(expected),'only current skills distributed')
console.log(JSON.stringify({status:'PASS',structuralChecks:checks,semanticModelEvaluation:false}))
