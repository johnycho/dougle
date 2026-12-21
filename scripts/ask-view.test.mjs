import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { spawn, execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { scene, shareCounts } from '../skills/dougle-ask/assets/scene.mjs'
import { serve, publish, locateOwner, terminalPreview } from '../skills/dougle-ask/assets/session.mjs'

const sample = { title: '주문 지연', time: '14:20', summary: '표본 1건입니다.', view: 'flow', unit: 'ms',
  items: [{ id: 'a', name: 'private service', status: 'ok', evidence: 'internal trace [1]', value: 12 }] }

test('only supported data shapes and evidence survive; no labels or raw values in sharing', () => {
  const result = scene({ ...sample, token: 'private', items: [{ ...sample.items[0], markup: '<p/>' }] })
  assert.deepEqual(result.items[0].from, [])
  assert(!JSON.stringify(result).includes('markup'))
  assert(!JSON.stringify(shareCounts(result)).includes('private'))
  assert.equal(shareCounts(result)[0].count, 1)
  for (const bad of [{ items: [] }, { items: Array(25).fill(sample.items[0]) }, { view: 'constructor' },
    { focus: 'x' }, { unit: null }, { items: [...sample.items, ...sample.items] }]) {
    assert.throws(() => scene({ ...sample, ...bad }))
  }
  for (const bad of [{ from: ['a'] }, { value: NaN }, { id: '<a>' }, { rate: -1 },
    { status: 'unknown' }, { status: 'bad' }, { evidence: '' }]) {
    assert.throws(() => scene({ ...sample, items: [{ ...sample.items[0], ...bad }] }))
  }
})
test('explicit findings preserve units, decimal points, minus signs and original citation markers', () => {
  const summary = '배포 버전은 2.4입니다. [1]\n• 침해 여부는 아직 모릅니다.'
  const evidence = ['- 요청 1건 [2]', '-20개', '서비스 A · 2.4']
  const result = scene({ ...sample, summary, items: [{ ...sample.items[0], evidence }] })
  assert.deepEqual(result.summary, ['배포 버전은 2.4입니다. [1]', '침해 여부는 아직 모릅니다.'])
  assert.deepEqual(result.items[0].evidence, ['요청 1건 [2]', '-20개', '서비스 A · 2.4'])
  assert.deepEqual(scene(result), result)
  for (const bad of [[], [null], [['text']], [''], Array(7).fill('abc'), ['a'.repeat(200),'b'.repeat(200)]]) {
    assert.throws(() => scene({ ...sample, summary: bad }))
  }
})
test('only direct source links survive repeated rendering and no URL enters the summary', () => {
  const item = sourceUrl => scene(scene({ ...sample, items: [{ ...sample.items[0], sourceUrl }] }))
  for (const url of ['https://team.slack.com/archives/C1234/p1234567890123456',
    'https://github.com/team/repo/blob/abc/a.js#L35',
    'https://ap-northeast-2.console.aws.amazon.com/ec2/home?region=ap-northeast-2#LoadBalancers:search=order',
    'https://team.grafana.net/d/abc/orders', 'https://app.datadoghq.com/apm/trace/1234']) {
    assert.equal(item(url).items[0].sourceUrl, url)
    assert(!JSON.stringify(shareCounts(item(url))).includes(url))
  }
  for (const url of ['javascript:alert(1)', 'http://127.0.0.1:1234/#secret', 'file:///tmp/example',
    'https://github.com.attacker.example/team/repo/issues/1', 'https://github.com@attacker.example/',
    'https://github.com/team/repo/issues/1?token=private', 'https://team.slack.com/redirect?url=1',
    'https://team.grafana.net/d/abc/orders#access_token=private', 'https://github.com/login', 1]) {
    assert.equal(item(url).items[0].sourceUrl, undefined)
  }
})
test('session reader is scoped, updates use a separate credential, end closes streams', async t => {
  let live = true
  const session = await serve(sample, () => live)
  t.after(() => session.close())
  const { origin, hash } = new URL(session.link)
  const auth = { Authorization: 'Bearer ' + hash.slice(1) }
  assert.equal((await fetch(origin + '/stream')).status, 403)
  assert.equal((await fetch(origin + '/stream', { headers: { ...auth, Origin: 'https://example.org' } })).status, 403)
  assert.equal((await fetch(origin + '/update', { method: 'POST', headers: auth })).status, 403)
  const shell = await fetch(origin)
  assert.equal(shell.headers.get('cache-control'), 'no-store')
  assert(!((await shell.text()).includes('private service')))
  const res = await fetch(origin + '/stream', { headers: auth })
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  assert.match((await reader.read()).value, /private service/)
  await publish(session.handle, { ...sample, title: '갱신됨' })
  assert.match((await reader.read()).value, /갱신됨/)
  live = false
  assert.equal((await reader.read()).done, true)
  await assert.rejects(fetch(origin))
})
test('a reused port receives no credentials or evidence from a stale update', async t => {
  const received = []
  const other = createServer((req, res) => {
    received.push([req.method, req.headers.authorization, req.url])
    res.writeHead(204, { 'Dougle-Session': 'different' }).end()
  })
  other.listen(0, '127.0.0.1')
  await once(other, 'listening')
  t.after(() => other.close())
  const stale = [other.address().port, 'a'.repeat(48), 'b'.repeat(48)].join('.')
  await assert.rejects(publish(stale, sample))
  assert.deepEqual(received, [['HEAD', undefined, '/session']])
})
test('a shell without an interactive owner fails closed', () => {
  assert.throws(() => locateOwner(31, () => ({ name: 'zsh', parent: 1 })))
  assert.equal(locateOwner(31, () => ({ name: 'node', script: '/x/@anthropic-ai/claude-code/cli.js' })), 31)
})
for (const host of ['claude','codex']) test('CLI helper under a synthetic ' + host + ' process', async t => {
  const path = await mkdtemp(join(tmpdir(), 'dougle-view-'))
  t.after(() => rm(path, { recursive: true, force: true }))
  const dir = join(path, 'long-installation-path-'.repeat(4), host === 'claude' ? '@anthropic-ai/claude-code' : '@openai/codex/bin')
  await mkdir(dir, { recursive: true })
  const file = join(dir, host === 'claude' ? 'cli.js' : 'codex.js')
  await writeFile(file, `
    const child = require('node:child_process').spawn(process.execPath, ['skills/dougle-ask/assets/session.mjs', 'start'],
      { stdio: ['pipe', 'inherit', 'inherit'] })
    child.stdin.end(JSON.stringify(${JSON.stringify(sample)}))
    child.once('exit', code => { if (code !== 0) process.exit(1) })
    process.stdin.resume()
  `)
  const proc = spawn(process.execPath, [file])
  t.after(() => proc.kill())
  let diagnostic = ''
  proc.stderr.on('data', chunk => { diagnostic += chunk })
  const exited = once(proc, 'exit')
  const result = await Promise.race([once(proc.stdout, 'data'), exited.then(() => null), wait(4000, null, { ref: false })])
  assert(result, diagnostic || 'No session link within 4 seconds')
  const { link, handle, preview } = JSON.parse(String(result[0]))
  assert.equal(preview, terminalPreview(scene(sample)))
  assert.ok(!preview.includes(handle) && !preview.includes(link))
  assert.equal((await fetch(link)).status, 200)
  const next = { ...sample, items: [{ ...sample.items[0], value: 78, status: 'alert' }] }
  const update = JSON.parse(execFileSync(process.execPath, ['skills/dougle-ask/assets/session.mjs', 'update'],
    { input: JSON.stringify({ handle, scene: next }), encoding: 'utf8' }))
  assert.deepEqual(update, { preview: terminalPreview(scene(next)) })
  assert.match(update.preview, /이상.*78 ms/)
  proc.stdin.end('end\n')
  await exited
  await wait(1150)
  await assert.rejects(fetch(link))
})
test('CLI compares measurements without sending private links or detailed evidence', () => {
  const data = { ...sample, items: [
    { ...sample.items[0], name: 'ALB A', value: 120 },
    { ...sample.items[0], id: 'b', name: 'ALB B', status: 'alert', value: 4820,
      sourceUrl: 'https://github.com/team/repo/issues/1' },
  ] }
  const preview = terminalPreview(scene(data))
  assert.match(preview, /ALB A.*120 ms/)
  assert.match(preview, /ALB B.*█{10}.*4,820 ms/)
  assert.doesNotMatch(preview, /internal trace|https:|sourceUrl/)
  assert.doesNotMatch(terminalPreview(scene({...data, items: data.items.map(i=>({...i,value:0}))})), /█/)
})
test('CLI preserves expected and observed numbers, chronology, missing values and uncertainty', () => {
  const row = sample.items[0]
  const timeline = terminalPreview(scene({ ...sample, view:'timeline', unit:'개', items: [
    {...row, name:'10시', value:100, expected:100},
    {...row, id:'b', name:'11시', status:'alert', value:80, expected:100},
  ] }))
  assert.match(timeline,/10시.*\n.*11시.*기대 100개.*실제 80개/)
  for (const view of ['impact','layers','compare']) {
    const preview = terminalPreview(scene({ ...sample, view, items: [
      {...row, name:'라이브러리', status:'suspect', value:undefined},
      {...row, id:'b', name:'주문 API', from:['a'], status:'unknown', value:undefined},
    ] }))
    assert.match(preview,/추정.*라이브러리/)
    assert.match(preview,/미확인.*주문 API/)
    if (view !== 'compare') assert.match(preview, /라이브러리 → \[미확인\] 주문 API/)
    assert.doesNotMatch(preview,/0|undefined|█/)
  }
})
test('CLI bounds long lists, keeps the focus and distinguishes zero from missing', () => {
  const items = Array.from({length:10}, (_,n)=>({...sample.items[0],id:String(n),name:'경로 '+n,value:n}))
  items[9].status = 'alert'
  items[8].status = 'unknown'
  delete items[8].value
  const preview = terminalPreview(scene({...sample,items,focus:'0'}))
  assert.match(preview,/경로 0.*0 ms/)
  assert.match(preview,/경로 9.*9 ms/)
  assert.match(preview,/외 6개/)
  assert.ok(preview.split('\n').length<=5)
})
