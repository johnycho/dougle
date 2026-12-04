// Developer check: the committed GUI bundle (static/app.js, app.css) is exactly what the React source builds.
// Builds skills/dougle-gui/web into a temporary folder and compares bytes. Needs `npm ci` in that folder first.
// Never starts the GUI.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
const root = resolve(import.meta.dirname, '..')
const web = resolve(root, 'skills/dougle-gui/web')
const committed = resolve(root, 'skills/dougle-gui/assets/dougle_gui/static')
const out = await mkdtemp(join(tmpdir(), 'dougle-gui-build-'))
try {
  const build = spawnSync(process.execPath, [resolve(web, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'warn'],
    {cwd: web, stdio: 'inherit'})
  assert.equal(build.status, 0, 'vite build failed (run npm ci in skills/dougle-gui/web first)')
  const sizes = {}
  for (const name of ['app.js', 'app.css']) {
    const built = await readFile(join(out, name))
    const current = await readFile(join(committed, name))
    assert.ok(built.equals(current), `${name} differs from the build of skills/dougle-gui/web; run npm run build there and commit the result`)
    sizes[name] = built.length
  }
  console.log(JSON.stringify({status: 'PASS', reproducible: true, bytes: sizes}))
} finally {
  await rm(out, {recursive: true, force: true})
}
