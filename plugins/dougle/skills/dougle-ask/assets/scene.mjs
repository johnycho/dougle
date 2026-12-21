// Shared by the session helper and the GUI. No templates, markup or commands from the model.
export const views = {
  flow: '요청 경로', impact: '영향 범위', timeline: '변화 추이',
  compare: '항목 비교', layers: '구성 계층',
}
export const states = { ok: '확인', alert: '이상', suspect: '추정', unknown: '미확인' }

function requireField(condition) {
  if (!condition) throw new Error('조사 화면의 데이터 형식을 확인해 주세요.')
}

function text(s, max) {
  requireField(typeof s === 'string' && s.trim() && s.length <= max && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(s))
  return s.trim()
}

// Keep single statements intact. Only explicit lines or array entries separate facts.
function prose(value, max) {
  const parts = Array.isArray(value) ? value : [value]
  requireField(parts.length > 0 && parts.length <= 6)
  const lines = []
  for (const part of parts) {
    requireField(typeof part === 'string' && part.length <= max && part.trim())
    for (const line of part.split(/\r?\n/)) {
      if (!line.trim()) continue
      lines.push(text(line.trim().replace(/^[-*•] +/u, ''), max))
    }
  }
  requireField(lines.length > 0 && lines.length <= 6 && lines.join('\n').length <= max)
  return lines.length === 1 ? lines[0] : lines
}

function number(n) {
  requireField(Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER)
  return n
}

// Permit direct resource pages only. A missing or unusable link must not hide the finding.
function evidenceURL(value) {
  if (typeof value !== 'string' || value.length > 2048 || !/^https:\/\/[a-z0-9.-]+\//.test(value) ||
      /[\s\\\u0000-\u001f\u007f]/.test(value)) return
  try {
    const url = new URL(value)
    const { hostname, pathname } = url
    const allowed = {
      region: /^[a-z0-9-]+$/, thread_ts: /^\d+\.\d+$/, cid: /^[CGD][A-Z0-9]+$/,
      from: /^\d+$/, to: /^\d+$/, orgId: /^\d+$/,
    }
    for (const [key, param] of url.searchParams) {
      if (!Object.hasOwn(allowed, key) || !allowed[key].test(param)) return
    }
    if (/token|secret|signature|password|credential|https?:|\/\//i.test(decodeURIComponent(url.hash))) return
    if ((/^[a-z0-9-]+\.slack\.com$/.test(hostname) && /^\/archives\/[CGD][A-Z0-9]+\/p\d+$/.test(pathname)) ||
        (hostname === 'github.com' && /^\/[\w.-]+\/[\w.-]+\/(?:blob|commit|issues|pull)\/.+/.test(pathname)) ||
        (/^(?:[a-z0-9-]+\.)?console\.aws\.amazon\.com$/.test(hostname) && /^\/(?:ec2|cloudwatch|ecs|rds|securityhub|inspector)\/home\/?$/.test(pathname)) ||
        (/^[a-z0-9-]+\.grafana\.net$/.test(hostname) && /^\/d\/[\w-]+\//.test(pathname)) ||
        (/^app\.datadoghq\.(?:com|eu)$/.test(hostname) && /^\/(?:dashboard|apm\/trace|monitors)\/[\w-]+/.test(pathname))) return url.href
  } catch { /* invalid URL or malformed escapes */ }
}

export function scene(input) {
  requireField(input && Array.isArray(input.items) && input.items.length > 0 && input.items.length <= 24)
  const ids = new Set()
  const items = input.items.map(row => {
    const id = text(row?.id, 24)
    requireField(/^[a-zA-Z0-9_-]+$/.test(id) && !ids.has(id))
    const status = text(row.status, 12)
    requireField(Object.hasOwn(states, status))
    const from = row.from ?? []
    requireField(Array.isArray(from) && from.every(parent => ids.has(parent)) && new Set(from).size === from.length)
    ids.add(id)
    const item = { id, name: text(row.name, 48), status, from, evidence: prose(row.evidence, 380) }
    const sourceUrl = evidenceURL(row.sourceUrl)
    if (sourceUrl) item.sourceUrl = sourceUrl
    for (const key of ['value', 'expected', 'rate']) {
      if (row[key] == null) continue
      requireField(status !== 'unknown' && (key !== 'rate' || row.rate >= 0))
      item[key] = number(row[key])
    }
    requireField(item.expected == null || item.value != null)
    requireField(item.rate == null || from.length <= 1)
    return item
  })
  const view = text(input.view, 16)
  requireField(Object.hasOwn(views, view))
  const numeric = items.some(row => row.value != null)
  if (view === 'timeline') requireField(numeric)
  const unit = numeric ? text(input.unit, 14) : ''
  if (input.focus != null) requireField(ids.has(input.focus))
  const focus = input.focus ?? items.find(i => i.status === 'alert')?.id ?? items[0].id
  return { title: text(input.title, 90), summary: prose(input.summary, 340), time: text(input.time, 60),
    view, unit, focus, items }
}

// Only closed vocabulary and counts go into a shareable image. No model strings, identifiers or URLs.
export function shareCounts(data) {
  return Object.keys(states).map(key => ({ label: states[key], count: data.items.filter(i => i.status === key).length }))
}
