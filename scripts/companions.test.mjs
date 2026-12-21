import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import test from 'node:test'

const skills = resolve(import.meta.dirname, '../skills')
const names = ['i-have-adhd','plain-language','dougle-humanize-korean']
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),'dougle-offline-'))
  t.after(() => rmSync(root, {recursive:true, force:true}))
  const assets = join(root,'dougle-ask/assets')
  cpSync(join(skills,'dougle-ask/assets'),assets,{recursive:true})
  const script = join(assets,'companions.pl')
  const run = (...args) => JSON.parse(execFileSync('/usr/bin/perl',[script,...args],{cwd:root,env:{HOME:root}}))
  return {root,run,assets,script}
}

test('fresh install and damaged managed files use pinned local bytes, healthy files stay untouched', t => {
  const {root,run} = fixture(t)
  assert.deepEqual(Object.values(run()),Array(3).fill('restored'))
  for (const name of names) {
    const original = readFileSync(join(skills,name,'SKILL.md'))
    assert.deepEqual(readFileSync(join(root,name,'SKILL.md')),original)
  }
  const style = join(root,names[0],'SKILL.md')
  const inode = statSync(style).ino
  assert.deepEqual(Object.values(run()),Array(3).fill('ready'))
  const edit = join(root,names[2],'references/roles/finalizer.md')
  rmSync(edit)
  const plain = join(root,names[1],'SKILL.md')
  writeFileSync(plain,'local changes')
  const result = run()
  assert.equal(result[names[2]],'restored')
  assert.equal(result[names[1]],'restored')
  assert.equal(statSync(style).ino,inode)
  assert.ok(existsSync(edit))
  const backup = readdirSync(join(root,names[1])).find(n=>n.endsWith('.bak'))
  assert.equal(readFileSync(join(root,names[1],backup),'utf8'),'local changes')
  assert.deepEqual(Object.values(run()),Array(3).fill('ready'))
})

test('standalone, disabled and linked installs remain unchanged', t => {
  const {root,run} = fixture(t)
  mkdirSync(join(root,names[0]))
  const own = join(root,names[0],'SKILL.md')
  writeFileSync(own,'personal')
  symlinkSync(names[0],join(root,names[1]))
  const result = run('--skip='+names[2])
  assert.equal(result[names[0]],'unmanaged')
  assert.equal(result[names[1]],'unmanaged')
  assert.equal(result[names[2]],'disabled')
  assert.ok(!existsSync(join(root,names[2])))
  assert.equal(run()[names[2]],'restored')
  assert.equal(readFileSync(own,'utf8'),'personal')
})

test('a linked subdirectory cannot redirect repair or block sibling recovery', t => {
  const {root,run} = fixture(t)
  run()
  const refs = join(root,names[2],'references')
  rmSync(refs,{recursive:true})
  symlinkSync(root,refs)
  rmSync(join(root,names[1]),{recursive:true})
  const result = run()
  assert.equal(result[names[2]],'unavailable')
  assert.equal(result[names[1]],'restored')
  assert.ok(!existsSync(join(root,'quick-rules.md')))
})

test('invalid repair data never writes companion files', t => {
  const {root,assets,script} = fixture(t)
  writeFileSync(join(assets,'companions.tsv.gz'),'corrupt')
  assert.notEqual(spawnSync('/usr/bin/perl',[script]).status,0)
  assert.deepEqual(readdirSync(root),['dougle-ask'])
})

test('temporary verification accepts preserved facts and rejects changed numbers, links and signatures', t => {
  const {root,run} = fixture(t)
  run()
  const before = '입고 7건을 확인했습니다. https://example.test/a\n✦ dougle'
  for (const after of [before, before.replace('7','8'),before.replace('/a','/b'),before.replace('✦ dougle','')]) {
    const result = spawnSync('python3',['-I','-B',join(root,names[2],'scripts/verify.py')],
      {input:JSON.stringify({before,after}),encoding:'utf8',env:{...process.env,TMPDIR:root}})
    assert.equal(result.stdout.trim(),after === before ? 'accept' : 'rollback',result.stderr)
    assert.equal(readdirSync(root).length,4)
  }
})

test('only a transiently failed companion retries in the background after 3 and 10 seconds', async t => {
  const {root,run,script} = fixture(t)
  // Inject two transient failures in the isolated copy. The production timer and child are unchanged.
  writeFileSync(script, readFileSync(script,'utf8').replace('my $dest =', `
    if ($name eq 'plain-language') {
        open my $log, '>>', "$root/attempts" or die;
        print {$log} time, "\\n";
        close $log;
        die "transient\\n" if ++$injected < 3;
    }
    my $dest =`).replace('sub repair {','my $injected = 0; sub repair {'))
  const first = run()
  assert.equal(first['plain-language'],'retry')
  assert.equal(first['dougle-humanize-korean'],'restored')
  assert.ok(!existsSync(join(root,'plain-language')))
  const deadline = Date.now()+20000
  while (Date.now() < deadline && !existsSync(join(root,'plain-language/SKILL.md'))) {
    await new Promise(done => setTimeout(done,200))
  }
  const [a,b,c,...extra] = readFileSync(join(root,'attempts'),'utf8').trim().split('\n').map(Number)
  assert.ok(b-a >= 3 && c-b >= 10)
  assert.deepEqual(extra,[])
  assert.ok(existsSync(join(root,'plain-language/SKILL.md')))
})
