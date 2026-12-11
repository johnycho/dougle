import { local, token } from './api';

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
  // "draft" while an outside step (a walkthrough, polishing, posting) still has to finish it.
  state?: 'published' | 'draft';
}
// An issue registered as a draft: shown apart from the list, as a preview.
export interface Draft { date: string; no: number; title: string; file: string }
export interface MagazineState {
  issues: Issue[];
  drafts?: Draft[];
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

// Where the frame loads an issue from. A page at its own address resolves its "#s3" links against itself, so
// in-page links move within the issue; inline HTML (srcdoc) would resolve them against the GUI's address.
// A frame sends no header, so an access token goes in the query (the server reads it for GET requests).
export function issueSrc(date: string): string {
  const path = local(`/api/magazine/${encodeURIComponent(date)}`);
  return token() ? `${path}?token=${encodeURIComponent(token())}` : path;
}

// The server answers JSON instead of the page (an issue removed meanwhile, a bad token): its error code.
export function frameError(doc: Document): string | null {
  if (!doc.contentType || doc.contentType === 'text/html') return null;
  try {
    const data = JSON.parse(doc.body ? doc.body.textContent || '' : '');
    return typeof data.error === 'string' ? data.error : 'magazine_not_found';
  } catch (_) { return 'magazine_not_found'; }
}

// The skill's last line: {"date":…,"no":…,"title":…,"file":…,"verified":{"checked":…,"removed":…}} on success,
// {"date":…,"error":…} on failure.
export function issueLine(text: string | null | undefined): { date: string; no?: number; title?: string; file?: string; error?: string; verified?: Issue['verified']; draft?: boolean } | null {
  const lines = String(text || '').trim().split('\n').map(l => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1] || '';
  if (!last.startsWith('{')) return null;
  try {
    const data = JSON.parse(last);
    if (!data || typeof data.date !== 'string' || !isDate(data.date)) return null;
    return { date: data.date, no: typeof data.no === 'number' ? data.no : undefined,
      title: typeof data.title === 'string' ? data.title : undefined, file: typeof data.file === 'string' ? data.file : undefined, error: typeof data.error === 'string' ? data.error : undefined,
      verified: verifiedText(data.verified) ? data.verified : undefined, draft: data.state === 'draft' ? true : undefined };
  } catch (_) { return null; }
}

// The topic part of an issue's address and file name: the title before its ':' with no character a file name
// cannot hold (/ \\ : * ? " < > | and controls), spaces as '-', '-' and '.' trimmed, at most 40 characters.
// An index entry whose file already names its topic (`<date>_<topic>.html`) gives that topic.
export function issueTopic(issue: { date: string; title?: string | null; file?: string | null }): string {
  const prefix = `${issue.date}_`;
  const file = issue.file || '';
  if (file.startsWith(prefix) && file.endsWith('.html') && file.length > prefix.length + 5) return file.slice(prefix.length, -5);
  const head = (issue.title || '').split(':')[0];
  const cleaned = head.replace(/[/\\:*?"<>|\u0000-\u001f\u007f-\u009f]/g, '').trim().replace(/\s+/g, '-');
  return Array.from(cleaned.replace(/^[-.]+|[-.]+$/g, '')).slice(0, 40).join('').replace(/[-.]+$/, '');
}

// The GUI address of an issue: #/magazine/2026-12-11_재고실사 (just the date when there is no topic). The page finds
// the issue by the first ten characters, so an old date-only address or a changed topic still opens it.
export function issuePath(issue: { date: string; title?: string | null; file?: string | null }): string {
  const topic = issueTopic(issue);
  return `#/magazine/${issue.date}${topic ? `_${encodeURIComponent(topic)}` : ''}`;
}

// The date an issue address names: its first ten characters.
export const routeDate = (route: string) => route.slice(0, 10);
// Two addresses that differ only in how their Korean is encoded are the same.
export function sameAddress(a: string, b: string): boolean {
  const plain = (v: string) => { try { return decodeURIComponent(v); } catch (_) { return v; } };
  return plain(a) === plain(b);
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

// The fragment the frame moved to ("#s3"), '' when none or unreadable.
export function frameHash(frame: HTMLIFrameElement): string {
  try { return frame.contentWindow ? frame.contentWindow.location.hash : ''; } catch (_) { return ''; }
}

// The frame has no scroll of its own (it is as tall as its content), so a link inside it that moves to "#s3" or
// "#item-102" scrolls the GUI page instead: the target's top lands under the phone's top bar. Returns whether the
// target exists.
export function scrollToTarget(frame: HTMLIFrameElement, hash: string): boolean {
  const doc = frame.contentDocument;
  let id = '';
  try { id = decodeURIComponent(hash.replace(/^#/, '')); } catch (_) { return false; }
  const target = id && doc ? doc.getElementById(id) : null;
  if (!target) return false;
  const bar = document.querySelector('.topbar');
  const offset = (bar ? bar.getBoundingClientRect().height : 0) + 12;
  const top = window.scrollY + frame.getBoundingClientRect().top + target.getBoundingClientRect().top - offset;
  const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: Math.max(0, Math.round(top)), behavior: still ? 'auto' : 'smooth' });
  return true;
}

// After following a link, the frame's address drops the fragment again (no navigation, no event), so the same
// link followed twice scrolls twice.
export function clearFrameHash(frame: HTMLIFrameElement) {
  try {
    const win = frame.contentWindow;
    if (win && win.location.hash) win.history.replaceState(win.history.state, '', win.location.href.split('#')[0]);
  } catch (_) { /* a frame of another origin is left alone */ }
}
