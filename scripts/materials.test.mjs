import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const sample = {
  scope: '입고', intent: '확정 시점', case: 'general', question: '언제 확정하나요?',
  answer: '검수 후 확정합니다.', claims: ['S001/C01'], sources: ['S001'], reviewed: true,
}
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'dougle-materials-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const root = join(home, '.dougle')
  mkdirSync(join(root, 'sources'), { recursive: true })
  for (const key of ['S001', 'S002']) writeFileSync(join(root, 'sources', key + '.md'), 'State: read\n')
  const perl = (argv, input, previous) => spawnSync('perl', argv, {
    env: { ...process.env, HOME: home, DOUGLE_PREVIOUS: previous || '' },
    input: JSON.stringify(input), encoding: 'utf8',
  })
  const run = (args, input, previous) => perl([resolve('skills/dougle-ask/assets/materials.pl'), ...args], input, previous)
  const read = (...args) => {
    const result = run(...args)
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
  return {root, run, read, perl}
}

test('reuse the confirmed intent, preserve evidence, distinguish scope and event, pin selections', t => {
  const {read, run, root} = fixture(t)
  const first = read(['record'], sample)
  const [match] = read(['lookup'], '입고')
  assert.equal(match.ref, first.ref)
  assert.equal(match.answer, undefined)
  assert.deepEqual(read(['lookup'], '출고'), [])
  const update = {...sample, question: '확정 시점은?', answer: '검수 후 확정합니다. 보류 건은 제외합니다.',
    sources: ['S002'], claims: ['S002/C02']}
  assert.notEqual(run(['record'], update).status, 0)
  const current = read(['record'], update, first.ref)
  assert.equal(current.id, first.id)
  assert.deepEqual(current.claims, ['S001/C01','S002/C02'])
  assert.deepEqual(current.sources, ['S001','S002'])
  assert.deepEqual(read(['list']), [current])
  assert.notEqual(run(['select', first.ref]).status, 0)
  assert.notEqual(run(['record'], sample, first.ref).status, 0)
  const other = read(['record'], {...sample, scope: '출고'})
  const event = read(['record'], {...sample, case: '첫 번째 지연'})
  assert.equal(read(['list']).length, 3)
  assert.deepEqual(read(['select', current.ref, event.ref]), [current,event])
  assert.notEqual(run(['select']).status, 0)
  assert.notEqual(run(['select', current.ref, current.ref]).status, 0)
  writeFileSync(join(root,'sources/S002.md'), 'State: disconnected\n')
  assert.notEqual(run(['select', other.ref, current.ref]).status, 0)
  assert.equal(read(['list']).length, 2)
})

test('reject unreviewed, sensitive, malformed, orphaned and symlinked records before storage', t => {
  const {read, run, root} = fixture(t)
  symlinkSync('S001.md', join(root,'sources/S003.md'))
  for (const bad of [{reviewed:false}, {raw:'transcript'}, {claims:[]}, {claims:['S002/C02']},
    {sources:['S003'], claims:['S003/C01']}, {sources:['../S001']}, {sources:['S999'], claims:['S999/C01']},
    ...['https://example.org', 'someone@example.org', '010-1234-5678', 'token=xyz', '/Users/test/key'].map(answer => ({answer}))]) {
    const result = run(['record'], {...sample, ...bad})
    assert.notEqual(result.status, 0)
    assert.equal(result.stdout,'')
  }
  assert.deepEqual(read(['list']), [])
})

test('publication gate checks the exact question and evidence set', t => {
  const {read, perl, root} = fixture(t)
  const q = read(['record'], sample)
  const stage = join(root,'stage')
  mkdirSync(stage)
  const claim = {id:'S001/C01',scope:'S001',core:{statement:sample.answer,scope:'S001',dependencies:[]},
    dependencies:[],evidence:[{source:'S001',revision:'v1',locator:'policy',provenance:'observed'}],
    history:[],alternatives:[],status:'needs_recheck'}
  const qa = {...claim, id:q.id, core:{...claim.core, statement:sample.question+' '+sample.answer,
    dependencies:[claim.id]}, dependencies:[claim.id]}
  function check(local, refs=[q.ref]) {
    const json = claims => JSON.stringify({format:'dougle-publication/v1',project:'demo',claims,files:{}})
    const paths = ['b','l','r','f'].map(name => join(root,name))
    for (const [i,path] of paths.entries()) writeFileSync(path, json(i % 2 ? local : []))
    writeFileSync(join(stage, 'publication.md'), '# Dougle publication\n\n```json\n'+json(local)+'\n```\n')
    return perl([resolve('skills/dougle-publish/scripts/check-publication.pl'),...paths,stage,'--questions',...refs])
  }
  const good = check([claim, qa])
  assert.equal(good.status, 0, good.stderr)
  assert.match(check([claim, {...claim,id:'S001/C02'}]).stderr, /question_claim_scope/)
  assert.match(check([{...claim,evidence:[{...claim.evidence[0],source:'S002'}]}]).stderr, /question_source_scope/)
  assert.match(check([claim], []).stderr, /question_selection_required/)
  assert.match(check([claim], ['unknown']).stderr, /question_unavailable/)
})
