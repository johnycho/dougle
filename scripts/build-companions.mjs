// Reproducible local repair data. Runtime unpacks only the pinned bundle beside its own script.
import { createHash } from 'node:crypto'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

const root = resolve(import.meta.dirname, '../skills')
const assets = resolve(root, 'dougle-ask/assets')
const archive = resolve(assets, 'companions.tsv.gz')
const helper = resolve(assets, 'companions.pl')
const files = {}
async function collect(dir, target, prefix = '') {
  for (const item of (await readdir(dir, {withFileTypes:true})).sort((a,b) => a.name < b.name ? -1 : 1)) {
    if (['__pycache__', '.DS_Store'].includes(item.name)) continue
    const path = resolve(dir, item.name)
    const name = prefix + item.name
    if (item.isDirectory()) await collect(path, target, name + '/')
    else {
      assert.ok(item.isFile() && /^[\w./-]+\.(md|py|json)$/.test(name), name)
      target[name] = (await readFile(path)).toString('base64')
    }
  }
}
for (const name of ['i-have-adhd', 'plain-language', 'dougle-humanize-korean']) {
  await collect(resolve(root, name), files[name] = {})
  assert.ok(files[name]['DOUGLE.md'] && files[name]['SKILL.md'])
}
// One tab-separated ASCII record per file. Avoid decoding a large JSON document with pure Perl.
const content = Object.entries(files).flatMap(([name, entries]) =>
  Object.entries(entries).map(([file, encoded]) => [name, file, encoded].join('\t'))).join('\n')
const checking = process.argv.includes('--check')
const data = checking ? await readFile(archive) : gzipSync(content, {level:9})
assert.equal(gunzipSync(data).toString(), content, 'Rebuild the companion bundle')
const script = await readFile(helper, 'utf8')
const digest = createHash('sha256').update(data).digest('hex')
const pinned = script.replace(/my \$pin = '[a-f0-9]+';/, "my $pin = '" + digest + "';")
assert.ok(pinned.includes(digest))
if (checking) assert.equal(pinned, script, 'Repair data digest changed')
else {
  await writeFile(archive, data)
  await writeFile(helper, pinned)
}
