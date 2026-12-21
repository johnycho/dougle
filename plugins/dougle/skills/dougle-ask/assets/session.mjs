// Optional Claude Code / Codex CLI adapter. No disk storage and no browser launch.
import { createServer, request } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFileSync, readlinkSync, realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { execFileSync, fork } from 'node:child_process'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { scene, states } from './scene.mjs'

const here = fileURLToPath(import.meta.url)
const limit = 32 * 1024
const key = () => randomBytes(24).toString('hex')
const local = '127.0.0.1'
const headers = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
}
const shell = '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>더글 · 현재 조사</title><style>body{background:#050f1b;color:white;margin:4vh auto;width:94%;max-width:1170px;font:16px sans-serif}</style><body><div id="view">조사 화면을 연결하고 있습니다.</div><script type="module" src="/client.mjs"></script></body></html>'

async function read(stream) {
  const parts = []
  let size = 0
  for await (const part of stream) {
    size += part.length
    if (size > limit) throw Error()
    parts.push(part)
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'))
}

export async function serve(initial, alive) {
  const reader = key(), writer = key(), instance = key(), subscribers = new Set()
  const files = new Map([['/', shell]])
  for (const name of ['client.mjs', 'scene.mjs', 'view.mjs', 'view.css']) {
    files.set('/' + name, await readFile(new URL(name, import.meta.url)))
  }
  let current = scene(initial)
  const update = () => 'data: ' + JSON.stringify(current) + '\n\n'
  const server = createServer({ requestTimeout: 3000 }, async (req, res) => {
    const send = (status, body = '', type = 'text/plain') => {
      res.writeHead(status, { ...headers, 'Content-Type': type + '; charset=utf-8' })
      res.end(body)
    }
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host)) return send(403)
    if (req.method === 'HEAD' && req.url === '/session' && !req.headers.origin) {
      res.setHeader('Dougle-Session', instance)
      return send(204)
    }
    if (req.method === 'GET' && files.has(req.url)) {
      return send(200, files.get(req.url), req.url === '/' ? 'text/html' : req.url.endsWith('.css') ? 'text/css' : 'text/javascript')
    }
    if (req.method === 'GET' && req.url === '/stream' && req.headers.authorization === 'Bearer ' + reader) {
      if (subscribers.size >= 12) return send(429)
      res.writeHead(200, { ...headers, 'Content-Type': 'text/event-stream' })
      res.write(update())
      subscribers.add(res)
      res.on('close', () => subscribers.delete(res))
      return
    }
    if (req.method === 'POST' && req.url === '/update' && !req.headers.origin && req.headers.authorization === 'Bearer ' + writer) {
      try {
        current = scene(await read(req))
        for (const client of subscribers) if (!client.write(update())) client.destroy()
        return send(204)
      } catch { return send(400) }
    }
    send(403)
  })
  await new Promise((yes, no) => server.once('error', no).listen(0, local, yes))
  const port = server.address().port
  const host = local + ':' + port
  const timer = setInterval(() => {
    if (!alive()) close()
  }, 750)
  function close() {
    clearInterval(timer)
    for (const client of subscribers) client.end()
    server.close()
    server.closeAllConnections()
  }
  return { link: 'http://' + host + '/#' + reader, handle: port + '.' + instance + '.' + writer, close }
}

// An expired handle's port may already belong to another local process.
// Verify the instance before transmitting either the credential or investigation data.
function checkInstance(port, instance) {
  return new Promise((yes, no) => {
    const req = request({ host: local, port, path: '/session', method: 'HEAD' }, res => {
      res.resume()
      if (res.statusCode === 204 && res.headers['dougle-session'] === instance) yes()
      else no(Error())
    })
    req.on('error', no).setTimeout(1200, () => req.destroy(Error()))
    req.end()
  })
}

export async function publish(handle, data) {
  const match = /^(\d{4,5})\.([a-f0-9]{48})\.([a-f0-9]{48})$/.exec(handle)
  if (!match || Number(match[1]) < 1024 || Number(match[1]) > 65535) throw Error()
  const body = JSON.stringify(scene(data))
  if (Buffer.byteLength(body) > limit) throw Error()
  await checkInstance(Number(match[1]), match[2])
  return new Promise((yes, no) => {
    const req = request({ host: local, port: Number(match[1]), path: '/update', method: 'POST',
      headers: { Authorization: 'Bearer ' + match[3], 'Content-Type': 'application/json' } }, res => {
      res.resume()
      if (res.statusCode === 204) yes()
      else no(Error())
    })
    req.on('error', no).setTimeout(1200, () => req.destroy(Error()))
    req.end(body)
  })
}

// Bind to the interactive CLI, never to a transient tool shell or an arbitrary login session.
export function locateOwner(pid, inspect) {
  for (let depth = 0; depth < 16 && pid > 1; depth++) {
    const { parent, name, script } = inspect(pid)
    if (/^(claude|codex)(?:-(?:aarch64|x86_64)-[a-z0-9_.-]+)?$/.test(name) ||
        (name === 'node' && /\/(?:@anthropic-ai\/claude-code\/cli|@openai\/codex\/bin\/codex)\.js$/.test(script))) return pid
    pid = parent
  }
  throw Error()
}
function inspect(pid) {
  // Linux ps can truncate long executable/script paths and comm can be a thread label.
  // procfs preserves the executable identity and argument boundaries without shell parsing.
  if (process.platform === 'linux') {
    const dir = '/proc/' + pid
    const name = basename(readlinkSync(dir + '/exe'))
    const parent = Number(readFileSync(dir + '/status', 'utf8').match(/^PPid:\s+(\d+)/m)?.[1])
    let script = ''
    if (name === 'node') {
      const file = readFileSync(dir + '/cmdline', 'utf8').split('\0', 2)[1]
      if (file?.startsWith('/')) {
        try { script = realpathSync(file) } catch { /* not a script */ }
      }
    }
    return { parent, name, script }
  }
  const ps = field => execFileSync('/bin/ps', ['-ww', '-p', String(pid), '-o', field + '='],
    { encoding: 'utf8', timeout: 500, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const name = basename(ps('comm'))
  let script = ''
  if (name === 'node') {
    const file = ps('args').split(/\s+/)[1]
    if (file?.startsWith('/')) {
      try { script = realpathSync(file) } catch { /* not a node script */ }
    }
  }
  return { parent: Number(ps('ppid')), name, script }
}

// Sent to the interactive host for its visible reply, never to the browser or Slack.
export function terminalPreview({ items, focus, unit, view }) {
  const priority = [items.find(i => i.id === focus), ...items.filter(i => i.status === 'alert')]
  if (view === 'timeline') priority.push(items[0], items.at(-1))
  priority.push(...items.filter(i => i.status !== 'ok'), ...items)
  const chosen = new Set()
  for (const row of priority) {
    chosen.add(row)
    if (chosen.size === 4) break
  }
  const rows = items.filter(i => chosen.has(i))
  const values = rows.map(i => i.value).filter(n => n != null)
  const peak = Math.max(0, ...values)
  const bars = values.length >= 2 && peak > 0 && Math.min(...values) >= 0 && rows.every(i => i.expected == null)
  const safe = s => s.replace(/[`\u0080-\u009f\u2028\u2029]/gu, ' ').trim()
  const number = n => n.toLocaleString('ko-KR', { maximumSignificantDigits: 17 })
  const measure = n => number(n) +
    (/^[a-zA-Z]/.test(unit) ? ' ' : '') + safe(unit)
  const labels = rows.map(i => {
    const label = '[' + states[i.status] + '] ' + safe(i.name)
    if (i.value != null || !i.from.length || !['flow', 'impact', 'layers'].includes(view)) return label
    const parent = items.find(p => p.id === i.from[0])
    const other = i.from.length > 1 ? ' 외 ' + (i.from.length - 1) + '개' : ''
    return safe(parent.name) + other + ' → ' + label
  })
  const width = s => [...s].reduce((sum, c) => sum + (c.codePointAt(0) > 255 ? 2 : 1), 0)
  const pad = Math.min(24, Math.max(...labels.map(width)))
  const lines = rows.map(({ value, expected, rate }, index) => {
    const label = labels[index]
    const prefix = label + ' '.repeat(Math.max(0, pad - width(label)) + 2)
    if (value == null) return rate == null ? label : prefix + number(rate) + ' 요청/초'
    if (expected != null) return prefix + '기대 ' + measure(expected) + ' → 실제 ' + measure(value)
    let bar = ''
    if (bars) {
      const count = Math.round(value / peak * 10)
      bar = (value > 0 && !count ? '▏' : '█'.repeat(count)).padEnd(10, '·') + '  '
    }
    return prefix + bar + measure(value)
  })
  if (items.length > rows.length) lines.push('외 ' + (items.length - rows.length) + '개 항목')
  return lines.join('\n')
}

async function main() {
  const op = process.argv[2]
  if (op === 'child' && process.send) {
    process.once('message', async ({ owner, data }) => {
      const alive = () => {
        try { process.kill(owner, 0); return true } catch { return false }
      }
      try {
        if (owner <= 1 || !alive()) throw Error()
        const { link, handle } = await serve(data, alive)
        process.send({ link, handle })
      } catch { process.exit(1) }
    })
    return
  }
  const input = await read(process.stdin)
  if (op === 'update') {
    const data = scene(input.scene)
    await publish(input.handle, data)
    console.log(JSON.stringify({ preview: terminalPreview(data) }))
    return
  }
  if (op !== 'start') throw Error()
  const data = scene(input)
  const owner = locateOwner(process.ppid, inspect)
  const worker = fork(here, ['child'], { detached: true, stdio: ['ignore','ignore','ignore','ipc'], env: {} })
  const ready = await new Promise((yes, no) => {
    const timer = setTimeout(() => { worker.kill(); no(Error()) }, 2000)
    worker.once('exit', () => { clearTimeout(timer); no(Error()) })
    worker.once('message', msg => { clearTimeout(timer); yes(msg) })
    worker.once('error', no)
    worker.send({ data, owner })
  })
  worker.disconnect()
  worker.unref()
  console.log(JSON.stringify({ ...ready, preview: terminalPreview(data) }))
}

if (process.argv[1] && realpathSync(process.argv[1]) === here) main().catch(() => {
  console.error('현재 CLI 세션에서 조사 화면을 연결할 수 없습니다. 일반 답변을 계속해 주세요.')
  process.exitCode = 1
})
