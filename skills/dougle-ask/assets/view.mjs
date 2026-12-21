import { scene, views, states, shareCounts } from './scene.mjs'
export { scene }

const colors = { ok: '#65e5dc', alert: '#ff8969', suspect: '#ffcf76', unknown: '#a2b7cc' }
const fmt = n => n.toLocaleString('ko-KR', { maximumFractionDigits: 6 })
const short = (s, n) => [...s].length > n ? [...s].slice(0, n - 1).join('') + '…' : s
const ink = item => colors[item.status]

function html(tag, text = '', cls = '') {
  const el = document.createElement(tag)
  el.className = cls
  el.textContent = text
  return el
}
function points(value) {
  if (!Array.isArray(value)) return html('p', value)
  const list = html('ul')
  for (const line of value) list.append(html('li', line))
  return list
}
function button(label, action, cls) {
  const b = html('button', label, cls)
  b.type = 'button'
  b.onclick = action
  return b
}
function svg(parent, tag, attrs, text) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  if (text != null) el.textContent = text
  parent.append(el)
  return el
}
function graph(stage, width, height) {
  const el = svg(stage, 'svg', { viewBox: '0 0 ' + width + ' ' + height, role: 'group' })
  el.style.width = '100%'
  el.style.minWidth = width * .88 + 'px'
  el.style.maxWidth = width * 1.25 + 'px'
  return el
}
function node(parent, item, x, y) {
  const g = svg(parent, 'g', { transform: 'translate(' + x + ' ' + y + ')', role: 'button',
    tabindex: 0, 'aria-label': item.name + ' · ' + states[item.status], 'data-id': item.id, class: 'node ' + item.status })
  g.style.setProperty('--ink', ink(item))
  svg(g, 'title', {}, item.name)
  return g
}

function network(stage, data) {
  const layered = data.view === 'layers'
  const levels = new Map(), columns = []
  for (const item of data.items) {
    const depth = item.from.length ? Math.max(...item.from.map(id => levels.get(id))) + 1 : 0
    levels.set(item.id, depth)
    ;(columns[depth] ??= []).push(item)
  }
  const vertical = stage.clientWidth > 0 && stage.clientWidth < 570
  const capacity = Math.max(...columns.map(col => col.length))
  const width = vertical ? Math.max(2, capacity) * 178 : columns.length * 216 - 32
  const height = vertical ? columns.length * 158 : Math.max(276, capacity * 148)
  const canvas = graph(stage, width, height)
  const coordinates = new Map()
  columns.forEach((col, i) => col.forEach((item, j) => {
    coordinates.set(item.id, vertical ? [(j + .5) * width / col.length, 70 + 158 * i]
      : [92 + i * 216, (j + .5) * height / col.length])
  }))
  const peak = Math.max(0, ...data.items.map(i => i.rate || 0))
  for (const item of data.items) {
    const [x, y] = coordinates.get(item.id)
    for (const id of item.from) {
      const [sx, sy] = coordinates.get(id)
      const mid = (sx + x) / 2
      const half = (sy + y) / 2
      const d = vertical ? 'M' + sx + ' ' + sy + ' C' + sx + ' ' + half + ' ' + x + ' ' + half + ' ' + x + ' ' + y
        : 'M' + sx + ' ' + sy + ' C' + mid + ' ' + sy + ' ' + mid + ' ' + y + ' ' + x + ' ' + y
      const uncertain = ['unknown', 'suspect'].includes(item.status)
      svg(canvas, 'path', { d, stroke: ink(item), 'stroke-dasharray': uncertain ? '5 6' : 'none',
        'stroke-opacity': .52, 'stroke-width': 1.6, fill: 'none' })
      if (!uncertain && data.view === 'flow' && item.rate > 0) {
        const step = 96 / Math.min(6, Math.ceil(item.rate / peak * 6))
        svg(canvas, 'path', { d, class: 'packet', fill: 'none', stroke: ink(item),
          'stroke-width': 4, 'stroke-linecap': 'round', 'stroke-dasharray': '2 ' + (step - 2) })
      }
    }
  }
  for (const item of data.items) {
    const [x, y] = coordinates.get(item.id)
    const g = node(canvas, item, x, y)
    svg(g, 'rect', { x: -79, y: -45, width: 158, height: 90, rx: 15, class: 'select', fill: 'none' })
    if (layered || data.view === 'flow') {
      const stack = svg(g, 'g', { class: layered ? 'stack spatial' : 'stack' })
      for (let i = 2; i >= 0; i--) {
        const plate = svg(stack, 'path', { class: 'plate', d: 'M-72 -18 L-57 -29 H72 V15 L57 27 H-72Z',
          opacity: 1 - i * .21 })
        plate.style.transform = 'translate3d(0,' + (i * 8 - 4) + 'px,' + (-i * 16) + 'px)'
      }
    } else {
      svg(g, 'rect', { class: 'plate', x: -72, y: -37, width: 144, height: 74, rx: data.view === 'impact' ? 30 : 11 })
    }
    svg(g, 'text', { y: -8 }, short(item.name, 9))
    svg(g, 'text', { y: 14, class: 'caption' }, item.value == null ? states[item.status] : short(fmt(item.value) + ' ' + data.unit, 13))
    const caption = [item.value != null && states[item.status], item.rate != null && fmt(item.rate) + '/s'].filter(Boolean)
    if (caption.length) svg(g, 'text', { y: 62 }, caption.join(' · '))
  }
}

function timeline(stage, data) {
  const values = data.items.flatMap(i => [i.expected, i.value]).filter(Number.isFinite)
  const lo = Math.min(...values, 0), hi = Math.max(...values, 0)
  const width = Math.max(350, data.items.length * 144)
  const x = i => (i + .5) * width / data.items.length
  const y = n => 226 - 175 * (n - lo) / (hi - lo || 1)
  const canvas = graph(stage, width, 300)
  for (const n of new Set([hi, lo])) {
    svg(canvas, 'path', { d: 'M0 ' + y(n) + 'h' + width, stroke: '#314458' })
  }
  for (const k of ['expected', 'value']) {
    data.items.forEach((item, i) => {
      const n = item[k]
      if (n == null) return
      const prev = data.items[i - 1]?.[k]
      const target = k === 'expected'
      if (prev != null) svg(canvas, 'path', { d: 'M' + x(i - 1) + ' ' + y(prev) + 'H' + x(i) + 'V' + y(n),
        fill: 'none', stroke: target ? '#c8d6eb' : '#65e5dc', 'stroke-width': target ? 6 : 3,
        'stroke-dasharray': target ? '6 5' : 'none' })
      if (target) svg(canvas, 'rect', { x: x(i) - 5, y: y(n) - 5, width: 10, height: 10, fill: '#c8d6eb' })
    })
  }
  data.items.forEach((item, i) => {
    const g = node(canvas, item, x(i), 0)
    svg(g, 'rect', { x: -60, y: 8, width: 120, height: 283, rx: 10, class: 'select', fill: 'transparent', 'pointer-events': 'all' })
    if (item.value != null) {
      svg(g, 'circle', { cy: y(item.value), r: 7, class: 'plate' })
      svg(g, 'text', { y: y(item.value) - 15, class: 'caption' }, fmt(item.value))
    }
    svg(g, 'text', { y: 257 }, short(item.name, 9))
    svg(g, 'text', { y: 280, class: 'caption' }, states[item.status])
  })
  if (data.items.some(i => i.expected != null)) stage.append(html('small', '━ 기록　┄ 예상 (' + data.unit + ')'))
}

function compare(stage, data) {
  const extent = Math.max(...data.items.flatMap(i => [Math.abs(i.value ?? 0), Math.abs(i.expected ?? 0)])) || 1
  const negative = data.items.some(i => i.value < 0 || i.expected < 0)
  const base = negative ? 50 : 0
  const size = n => n / extent * (100 - base)
  for (const item of data.items) {
    const row = button('', null, 'row')
    row.dataset.id = item.id
    row.style.setProperty('--ink', ink(item))
    const bar = html('span', '', 'bar')
    if (item.value != null) {
      const mark = html('i')
      mark.style.width = Math.abs(size(item.value)) + '%'
      mark.style.marginLeft = (base + Math.min(0, size(item.value))) + '%'
      bar.append(mark)
    }
    if (item.expected != null || negative) {
      const tick = html('b')
      tick.style.left = (base + size(item.expected ?? 0)) + '%'
      bar.append(tick)
    }
    row.append(html('span', item.name), bar, html('span', item.value == null ? states[item.status] : fmt(item.value) + ' ' + data.unit))
    stage.append(row)
  }
  if (data.items.some(i => i.expected != null)) stage.append(html('small', '흰 눈금 · 예상값'))
}

export function shareImage(data) {
  const canvas = html('canvas')
  canvas.width = 900
  canvas.height = 464
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#091726'
  ctx.fillRect(0, 0, 900, 464)
  ctx.fillStyle = '#effaff'
  ctx.font = 'bold 34px sans-serif'
  ctx.fillText(views[data.view] + ' · 조사 항목 요약', 46, 65)
  shareCounts(data).forEach(({ label, count }, i) => {
    ctx.fillStyle = Object.values(colors)[i]
    ctx.font = '26px sans-serif'
    ctx.fillText(label, 46, 135 + i * 65)
    ctx.fillRect(210, 113 + i * 65, 515 * count / data.items.length, 24)
    ctx.fillText(count + '건', 760, 135 + i * 65)
  })
  ctx.fillStyle = '#65e5dc'
  ctx.fillText('✦ dougle', 46, 425)
  return canvas
}

function evidenceLink(item) {
  if (!item.sourceUrl) return
  const host = new URL(item.sourceUrl).hostname
  const label = host.endsWith('.slack.com') ? 'Slack 원문' : host === 'github.com' ? 'GitHub 원문'
    : host.endsWith('.amazon.com') ? 'AWS 콘솔' : host.endsWith('.grafana.net') ? 'Grafana' : 'Datadog'
  const link = html('a', label + ' 보기 ↗', 'primary')
  link.href = item.sourceUrl
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.title = host
  return link
}

// Shadow DOM keeps the stand-alone and embedded views identical.
export function mount(host, css) {
  const root = host.shadowRoot || host.attachShadow({ mode: 'open' })
  let data, chosen, manual = false, paused = false
  const main = html('main')
  const head = html('header'), title = html('h2'), sub = html('div', '', 'summary')
  const section = html('section'), aside = html('aside')
  const mode = html('small'), stage = html('div', '', 'stage')
  const motion = button('Ⅱ', () => {
    paused = !paused
    main.classList.toggle('paused', paused)
    motion.textContent = paused ? '▶' : 'Ⅱ'
    motion.title = paused ? '동작 재생' : '동작 멈춤'
    motion.setAttribute('aria-label', motion.title)
  }, 'motion')
  motion.title = '동작 멈춤'
  motion.setAttribute('aria-label', motion.title)
  head.append(html('span', '✦ dougle', 'brand'), mode, motion)
  section.append(stage, aside)
  main.append(head, title, sub, section)
  root.replaceChildren(html('style', css), main)

  function select(id, user, scroll) {
    chosen = id
    manual = user
    const item = data.items.find(i => i.id === id)
    for (const el of stage.querySelectorAll('[data-id]')) {
      el.setAttribute('aria-pressed', String(el.dataset.id === id))
      if (scroll && el.dataset.id === id) {
        const bounds = el.getBoundingClientRect()
        const panel = stage.getBoundingClientRect()
        const left = stage.scrollLeft + bounds.left - panel.left - (stage.clientWidth - bounds.width) / 2
        const top = stage.scrollTop + bounds.top - panel.top - (stage.clientHeight - bounds.height) / 2
        if (stage.scrollTo) stage.scrollTo({ left, top, behavior: paused || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
      }
    }
    const s = html('small', states[item.status])
    s.style.color = ink(item)
    aside.replaceChildren(s, html('h3', item.name))
    if (item.value != null) aside.append(html('strong', fmt(item.value) + ' ' + data.unit))
    const facts = []
    if (item.rate != null) facts.push('초당 요청 ' + fmt(item.rate) + '건')
    if (item.expected != null) {
      const diff = item.value - item.expected
      const suffix = data.unit === '개' || data.unit === '건' ? data.unit : ' ' + data.unit
      facts.push('예상 ' + fmt(item.expected) + suffix)
      facts.push(diff === 0 ? '예상과 일치' : '예상보다 ' + fmt(Math.abs(diff)) + suffix + (diff < 0 ? ' 적음' : ' 많음'))
    }
    const details = facts.concat(item.evidence)
    aside.append(points(details.length === 1 ? details[0] : details))
    const link = evidenceLink(item)
    if (link) aside.append(link)
  }
  function activate(event) {
    const target = event.target.closest('[data-id]')
    if (target) select(target.dataset.id, true, false)
  }
  stage.onclick = activate
  stage.onkeydown = e => {
    if (['Enter', ' '].includes(e.key) && e.target.matches('g[data-id]')) {
      e.preventDefault()
      activate(e)
    }
  }
  return raw => {
    const next = scene(raw)
    if (!next.items.some(i => i.id === chosen)) manual = false
    data = next
    title.textContent = data.title
    sub.replaceChildren(points(data.summary))
    mode.textContent = views[data.view] + '  /  ' + data.time
    stage.replaceChildren()
    const draw = data.view === 'timeline' ? timeline : data.view === 'compare' ? compare : network
    draw(stage, data)
    motion.hidden = draw !== network || !stage.querySelector('.packet')
    if (!paused && draw !== compare) stage.firstElementChild.classList.add('enter')
    select(manual ? chosen : data.focus, manual, !manual)
  }
}
