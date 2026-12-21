// Exercises the documented file-catalog contract with an isolated third-host fixture.
// This verifies loading semantics only; it does not claim a real provider integration.
import assert from 'node:assert/strict'
import {mkdtemp, mkdir, readFile, readdir, cp, rm, stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {resolve, dirname} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const temp = await mkdtemp(resolve(tmpdir(), 'dougle-third-host-'))
const catalog = new Map()
const loaded = []

try {
  const installed = resolve(temp, 'catalog')
  await mkdir(installed)
  for (const name of ['dougle-ask', 'dougle-connect', 'dougle-publish', 'dougle-schedule', 'i-have-adhd', 'plain-language', 'dougle-humanize-korean']) {
    const source = resolve(root, 'skills', name)
    const destination = resolve(installed, name)
    await cp(source, destination, {recursive: true, filter: path => !path.includes('/.venv/') && !path.includes('/node_modules/')})
    const skillText = await readFile(resolve(destination, 'SKILL.md'), 'utf8')
    const frontmatterName = skillText.match(/^name: ([^\n]+)$/m)?.[1]
    assert.equal(frontmatterName, name, `catalog name matches frontmatter for ${name}`)
    catalog.set(name, destination)
  }

  // Mock non-Claude host: catalog lookup + full-file instruction load; no Skill tool exists.
  async function loadSkill(name) {
    const directory = catalog.get(name)
    assert.ok(directory, `skill is registered: ${name}`)
    const entry = await readFile(resolve(directory, 'SKILL.md'), 'utf8')
    const references = []
    for (const match of entry.matchAll(/\]\(([^)]+\.md)(?:#[^)]+)?\)/g)) {
      if (match[1].includes('://')) continue
      const target = resolve(directory, match[1].split('#')[0])
      assert.equal((await stat(target)).isFile(), true, `reference exists for ${name}: ${match[1]}`)
      references.push(await readFile(target, 'utf8'))
    }
    loaded.push({name, entry, references})
    return {ok: true, method: 'catalog-file-load', name, referenceCount: references.length}
  }

  const ask = await loadSkill('dougle-ask')
  assert.equal(ask.ok, true)
  assert.match(loaded[0].entry, /Codex \/ hosts without a Skill tool/)
  assert.ok(loaded[0].references.some(text => text.includes('# Host integration contract')))
  for (const name of ['dougle-connect', 'dougle-publish', 'dougle-schedule']) {
    const result = await loadSkill(name)
    assert.equal(result.ok, true)
    assert.ok(loaded.at(-1).references.some(text => text.includes('# Host integration contract')))
  }
  for (const name of ['i-have-adhd', 'plain-language', 'dougle-humanize-korean']) {
    assert.equal((await loadSkill(name)).ok, true)
    if (name === 'dougle-humanize-korean') {
      assert.ok(loaded.at(-1).references.some(text => text.includes('자체검증 체크리스트')))
    }
    assert.ok(loaded.at(-1).entry.includes(`name: ${name}`))
  }

  // Missing capability is represented as unavailable; it cannot be reported as a registered timer.
  const hostCapabilities = new Set(['catalog-load', 'file-read', 'memory-write'])
  const scheduleResult = hostCapabilities.has('local-scheduler') ? 'scheduled' : 'recurrence-unavailable'
  assert.equal(scheduleResult, 'recurrence-unavailable')
  const slackDelivery = hostCapabilities.has('slack-write') ? 'writer-available-needs-user-approval' : 'posting-unavailable'
  assert.equal(slackDelivery, 'posting-unavailable')
  const publish = hostCapabilities.has('checked-repository-write') ? 'eligible-for-skill-gates' : 'blocked-no-writer'
  assert.equal(publish, 'blocked-no-writer')
  assert.ok(!loaded.some(item => item.name === 'dougle-bot'))
  console.log(JSON.stringify({status: 'PASS', host: 'isolated-third-host-fixture', loaded: loaded.map(item => item.name), schedule: scheduleResult, slack: slackDelivery, publish, realProviderIntegration: false}))
} finally {
  await rm(temp, {recursive: true, force: true})
}
