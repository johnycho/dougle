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
  check(p.name === 'dougle' && p.version === '0.8.135', `${host} manifest`)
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
for (const name of ['dougle-connect','dougle-ask','dougle-review-code','dougle-review-plan','dougle-review-ticket','dougle-publish','dougle-fetch','dougle-remove','dougle-schedule','dougle-bot','dougle-gui','i-have-adhd','plain-language','dougle-humanize-korean']) {
 const dir=resolve(root,'skills',name)
 const all=await files(dir)
 check(all.length===(name==='dougle-gui'?134:name==='dougle-bot'?8:name==='dougle-schedule'?5:['i-have-adhd','plain-language'].includes(name)?3:name==='dougle-humanize-korean'?18:name==='dougle-ask'?25:['dougle-review-code','dougle-review-plan','dougle-review-ticket'].includes(name)?1:name==='dougle-publish'?19:name==='dougle-remove'?11:name==='dougle-fetch'?9:7),'only declared skill resources')
 for(const p of all) {
  const isViewAsset = name==='dougle-ask' && ['impact.pl','team-updates.pl','materials.pl','companions.pl','companions.tsv.gz','session.mjs','scene.mjs','view.mjs','client.mjs','view.css'].some(file=>p===resolve(dir,'assets',file))
  const isEditorAsset = name==='dougle-humanize-korean' && /^(scripts\/(checks|console|restore_modality|verify|verify_gates)\.py|references\/(metrics(_v2)?\.py|baseline(_v2)?\.json))$/.test(p.slice(dir.length+1))
  const isRecovery = name==='dougle-remove' && p===resolve(dir,'assets/recovery.pl')
  const isPublishScanner = name==='dougle-publish' && ['scripts/publish.pl','scripts/PublicationScope.pm','scripts/PublicationTransport.pm','scripts/share-copy.pl','scripts/check-publication.pl','scripts/check-sensitive.sh','scripts/check-sensitive-fast.pl','scripts/sensitive-rules.awk'].includes(p.slice(dir.length+1))
  const isBotResource = name==='dougle-bot' && ['scripts/bot.sh','assets/slack-manifest.yaml','assets/requirements.txt','assets/runtime.sha256','assets/dougle_bot-0.1.31-py3-none-any.whl'].includes(p.slice(dir.length+1))
  // The GUI keeps its runtime (assets), its built page (static: app.js and app.css are the build output of web/),
  // the React source with its lock file and tests (web/), and the Python tests and settings in the skill folder.
  const isGuiResource = name==='dougle-gui' && /^(scripts\/gui\.sh|pyproject\.toml|assets\/dougle_gui\/(\w+\.py|agents\/\w+\.py|static\/(app\.js|app\.css|index\.html|theme\.js|favicon\.png))|tests\/\w+\.py|web\/(package\.json|package-lock\.json|tsconfig\.json|vite\.config\.ts|src\/([\w-]+\/)?[\w.-]+\.(tsx?|css)))$/.test(p.slice(dir.length+1))
  check(p.endsWith('.md') || isViewAsset || isRecovery || isEditorAsset || isPublishScanner || isBotResource || isGuiResource,'only declared skill resources and optional bot and GUI runtimes')
  // Every file, text or binary (wheel, icon, built GUI bundle), is compared byte for byte with the plugin copy.
  const relative=p.slice(resolve(root,'skills').length+1)
  const bytes=await readFile(p)
  check(bytes.equals(await readFile(resolve(root,'plugins/dougle/skills',relative))),'plugin copy current (bytes identical)')
  if(p.endsWith('.whl') || p.endsWith('.png')) continue
  if(p.endsWith(".gz")) continue
  const text=bytes.toString('utf8')
  for(const match of (p.endsWith('.md') ? text : '').matchAll(/\]\(([^)]+)\)/g)) {
   if(match[1].includes('://') || match[1].startsWith('#')) continue
   check((await stat(resolve(dirname(p),decodeURIComponent(match[1].split('#')[0])))).isFile(),'reference resolves')
  }
 }
 const skill=await readFile(resolve(dir,'SKILL.md'),'utf8')
 if(name.startsWith('dougle-') && name!=='dougle-humanize-korean')
  check(skill.includes('references/companions.md'), name+' includes offline recovery and permission rules')
 check(skill.startsWith(`---\nname: ${name}\ndescription: `),'skill metadata')
}
check(await readFile(resolve(root,'skills/dougle-connect/references/organization.md'),'utf8')===await readFile(resolve(root,'skills/dougle-ask/references/organization.md'),'utf8'),'shared protocol')
for (const name of ['dougle-publish','dougle-fetch','dougle-remove']) check(await readFile(resolve(root,'skills/dougle-connect/references/organization.md'),'utf8')===await readFile(resolve(root,`skills/${name}/references/organization.md`),'utf8'),'shared organization')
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
 for (const name of ['connect','publish','fetch','remove']) check(canonical===await readFile(resolve(root,`skills/dougle-${name}/references`,resource),'utf8'),'shared detail identical')
}
const ask=await readFile(resolve(root,'skills/dougle-ask/SKILL.md'),'utf8')
const org=await readFile(resolve(root,'skills/dougle-ask/references/organization.md'),'utf8')
const replyFormat=await readFile(resolve(root,'skills/dougle-ask/references/questioner-reply.md'),'utf8')
check(org.includes('../../dougle-ask/references/questioner-reply.md') && org.includes('## Slack reply signature') &&
      org.includes('## User-facing language and tone') && replyFormat.includes('**✦ dougle**'), 'shared questioner reply format')
check(ask.includes('references/questioner-reply.md') && ask.includes('references/organization.md#slack-reply-signature') && ask.includes('Never provide an unsigned Slack draft') &&
      ask.includes('bot body contains no personal-account signature'), 'personal Slack signature required, bot exempt')
const visual=await readFile(resolve(root,'skills/dougle-ask/references/visualization.md'),'utf8')
for (const instructions of [ask, visual]) {
 const chart=instructions.indexOf('fenced `text` block')
 check(chart>=0 && instructions.indexOf('자세한 내용은 브라우저에서 확인하세요 ↗', chart)>chart,
       'visible CLI chart precedes browser link')
}
const hostContract=await readFile(resolve(root,'skills/dougle-ask/references/host-integration.md'),'utf8')
check(hostContract.includes('Claude and Codex registration') && hostContract.includes('Missing capability means blocked') &&
      hostContract.includes('A permission to read does not grant write permission'),'portable host contract retains registration and security boundaries')
for (const name of ['dougle-connect','dougle-fetch','dougle-publish','dougle-remove','dougle-review-code','dougle-review-plan','dougle-review-ticket','dougle-schedule']) {
 const text=await readFile(resolve(root,`skills/${name}/SKILL.md`),'utf8')
 check(text.includes('host integration contract') || text.includes('호스트 연결 계약'),'direct skill reuses host contract')
}
const editor=await readFile(resolve(root,'skills/dougle-humanize-korean/SKILL.md'),'utf8')
check(editor.includes('user-invocable: false') && ask.includes('dougle:dougle-humanize-korean') &&
      ask.includes('../dougle-humanize-korean/SKILL.md'), 'automatic Korean editing on both hosts')
const rules=await readFile(resolve(root,'skills/dougle-humanize-korean/references/quick-rules.md'))
check(createHash('sha256').update(rules).digest('hex')==='a4e41dad3a7cd341ac7119912257d6a679efe297aa7374feb71dff6e807997eb', 'upstream humanize-korean rules intact')
const plain=await readFile(resolve(root,'skills/plain-language/SKILL.md'),'utf8')
check(plain.includes('user-invocable: false'),'plain-language hidden from user commands')
check(!plain.includes('disable-model-invocation:'),'plain-language model callable')
for (const name of ['dougle-fetch','dougle-remove']) check(await readFile(resolve(root,'skills/dougle-publish/references/merge.md'),'utf8')===await readFile(resolve(root,`skills/${name}/references/merge.md`),'utf8'),'shared ordered merge rules')
const companion=await readFile(resolve(root,'skills/i-have-adhd/SKILL.md'),'utf8')
check(!companion.includes('disable-model-invocation:'),'companion model invocation enabled')
check(companion.includes('user-invocable: false'),'companion hidden from Claude user commands')
check(await readFile(resolve(root,'skills/i-have-adhd/LICENSE.md'),'utf8')===await readFile(resolve(root,'skills/dougle-ask/references/i-have-adhd-LICENSE.md'),'utf8'),'companion license retained')
// The domain code review, plan review and ticket check refer to the ask rules instead of copying them, and stay read-only.
for (const [name, words] of [
 ['dougle-review-code',['`git fetch`·checkout·stash·reset','지식으로 저장하지 않습니다','도메인 리뷰 해당 없음','**확인 범위:**']],
 ['dougle-review-plan',['고치거나 댓글을 달지 않습니다','지식으로 저장하지 않습니다','계획 검토 해당 없음','**확인 범위:**']],
 ['dougle-review-ticket',['고치거나 댓글을 달지 않습니다','지식으로 저장하지 않습니다','관련 지식 없음','`dougle-review-plan`이 맡습니다']]
]) {
 const review=await readFile(resolve(root,`skills/${name}/SKILL.md`),'utf8')
 check(review.includes('](../dougle-ask/references/organization.md)') && review.includes('`dougle-ask`를 직접 호출하지 않고'),`${name} reuses ask rules`)
 for (const word of words) check(review.includes(word),`${name} ${word}`)
}
// The magazine is written by an outside automation and read from Confluence: no magazine skill is distributed, and the
// GUI starts no magazine run.
check(!(await readdir(resolve(root,'skills'))).includes('dougle-magazine'),'no magazine skill')
const expected=['dougle-connect','dougle-ask','dougle-review-code','dougle-review-plan','dougle-review-ticket','dougle-publish','dougle-fetch','dougle-remove','dougle-schedule','dougle-bot','dougle-gui','i-have-adhd','plain-language','dougle-humanize-korean'].sort()
for(const base of ['skills','plugins/dougle/skills']) check(JSON.stringify((await readdir(resolve(root,base))).sort())===JSON.stringify(expected),'only current skills distributed')
console.log(JSON.stringify({status:'PASS',structuralChecks:checks,semanticModelEvaluation:false}))
