import { ApiError, local, token } from './api';

// The server's magazine shapes (GET /api/magazine).
export interface Issue {
  no: number;
  date: string;
  title: string;
  summary: string;
  topics: string[];
  systems: string[];
  file: string;
  created_at: string;
  // Counts of the skill's verification pass; null for an entry written before the field existed.
  verified?: { checked: number; removed: number } | null;
}
export interface MagazineState {
  issues: Issue[];
  today: string;
  today_exists: boolean;
  active: { id: string; kind: string } | null;
  index_error: string | null;
  folder?: string;
}

export const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

// The '오늘 호 만들기' button: off while today's issue exists, any run is going (one run at a time) or the index is
// unreadable (the skill would stop on it). The reason is shown under the button.
export function makeState(state: MagazineState | null, busy: boolean): { disabled: boolean; reason: string | null } {
  if (!state) return { disabled: true, reason: null };
  if (state.today_exists) return { disabled: true, reason: 'today' };
  if (state.active) return { disabled: true, reason: state.active.kind === 'magazine' ? 'making' : 'busy' };
  if (state.index_error) return { disabled: true, reason: 'index' };
  return { disabled: busy, reason: null };
}

// An issue page as text: it is HTML, not JSON, and goes into the sandboxed frame as it is.
export async function issueHtml(date: string): Promise<string> {
  const headers: Record<string, string> = {};
  if (token()) headers['X-Dougle-Token'] = token();
  const response = await fetch(local(`/api/magazine/${encodeURIComponent(date)}`), { headers });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new ApiError(data.error || String(response.status));
  }
  return response.text();
}

// The skill's last line: {"date":…,"no":…,"title":…,"file":…,"verified":{"checked":…,"removed":…}} on success,
// {"date":…,"error":…} on failure.
export function issueLine(text: string | null | undefined): { date: string; no?: number; title?: string; error?: string; verified?: Issue['verified'] } | null {
  const lines = String(text || '').trim().split('\n').map(l => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1] || '';
  if (!last.startsWith('{')) return null;
  try {
    const data = JSON.parse(last);
    if (!data || typeof data.date !== 'string' || !isDate(data.date)) return null;
    return { date: data.date, no: typeof data.no === 'number' ? data.no : undefined,
      title: typeof data.title === 'string' ? data.title : undefined, error: typeof data.error === 'string' ? data.error : undefined,
      verified: verifiedText(data.verified) ? data.verified : undefined };
  } catch (_) { return null; }
}

// "검증 42항목 · 뺀 항목 3" for valid counts, '' otherwise.
export function verifiedText(value: unknown): string {
  const v = value as { checked?: unknown; removed?: unknown } | null;
  const count = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0;
  if (!v || typeof v !== 'object' || !count(v.checked) || !count(v.removed)) return '';
  return `검증 ${v.checked}항목 · 뺀 항목 ${v.removed}`;
}

// Inside the frame: the GUI's theme, and links that open a new tab (only web links; anything else loses its href).
export function prepareIssue(doc: Document, theme: string) {
  doc.documentElement.setAttribute('data-theme', theme);
  doc.querySelectorAll('a[href]').forEach(a => {
    const href = a.getAttribute('href') || '';
    if (href.startsWith('#')) return;
    if (/^https?:\/\//i.test(href)) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    } else a.removeAttribute('href');
  });
}

// The frame takes the height of its content, again whenever the content grows (an image decoded, the width changed).
export function fitFrame(frame: HTMLIFrameElement): number {
  const doc = frame.contentDocument;
  if (!doc || !doc.documentElement) return 0;
  const height = Math.ceil(Math.max(doc.documentElement.scrollHeight, doc.body ? doc.body.scrollHeight : 0));
  if (height) frame.style.height = `${height}px`;
  return height;
}
