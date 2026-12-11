import { local, token } from './api';
import { keepTokens } from './markdown';
import { fitTables, HINT_CLASS, NARROW_ATTR } from './tables';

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

// A phone view for every issue, put into the frame by the GUI (the issue file stays as written). The media query is
// read against the frame's own width, so a wide screen keeps the issue's design. The phone browser does not enlarge
// the text on its own; the body is 15px with a 1.6 line height and the headings shrink with it; the margins get
// narrower; a table's columns keep a minimum width (label column 6em, others 7em, a column of short values as
// narrow as its text, see lib/tables.ts) and the table scrolls sideways inside its own box under a line saying so;
// a diagram or screenshot takes the full width, and a tap on it shows it larger in a box that scrolls sideways and
// a second tap puts it back (see `fitZoom`). `:root` puts these rules above the issue's own.
export const PHONE_STYLE_ID = 'dougle-phone';
export const ZOOM_CLASS = 'dougle-zoom';
export const ZOOM_HIT_CLASS = 'dougle-zoom-hit';
export const PHONE_CSS = `
:root{-webkit-text-size-adjust:100%;text-size-adjust:100%}
@media (max-width:640px){
:root body{font-size:15px;line-height:1.6}
:root article{padding:16px 12px 28px}
:root h1{font-size:1.45em;line-height:1.3}
:root h2{font-size:1.2em;margin:1.6em 0 .5em}
:root h3{font-size:1.05em;margin:1.2em 0 .35em}
:root .lead{font-size:1.05em;margin:0 0 1.2em}
:root table{display:block;width:auto;max-width:100%;overflow-x:auto;font-size:.85em}
:root th,:root td{padding:4px 7px;min-width:7em;word-break:keep-all;overflow-wrap:break-word}
:root tr>:first-child{min-width:6em}
:root th[${NARROW_ATTR}],:root td[${NARROW_ATTR}]{min-width:0;white-space:nowrap}
:root td .nowrap,:root th .nowrap{white-space:nowrap}
:root td .long,:root th .long{overflow-wrap:anywhere}
:root pre{font-size:.85em;overflow-x:auto}
:root aside{padding:10px 12px}
:root figure{margin:1.2em 0;max-width:100%}
:root figure svg,:root figure img{width:100%;max-width:100%;height:auto}
}
:root .${ZOOM_CLASS}{position:absolute;width:1px;height:1px;margin:0;opacity:0;pointer-events:none}
:root .${ZOOM_HIT_CLASS}{display:block;cursor:zoom-in;-webkit-tap-highlight-color:transparent}
:root .${ZOOM_CLASS}:checked+.${ZOOM_HIT_CLASS}{overflow-x:auto;overscroll-behavior-x:contain;cursor:zoom-out}
:root .${ZOOM_CLASS}:checked+.${ZOOM_HIT_CLASS}>svg,:root .${ZOOM_CLASS}:checked+.${ZOOM_HIT_CLASS}>img{width:clamp(150%,var(--dougle-natural,200%),300%);max-width:none}
:root .${ZOOM_CLASS}:focus-visible+.${ZOOM_HIT_CLASS}{outline:2px solid currentColor;outline-offset:2px}
:root .${HINT_CLASS}{margin:1em 0 -.6em;font-size:.8em;color:var(--muted,#888)}
`;
export function fitIssueToPhone(doc: Document) {
  if (!doc.getElementById(PHONE_STYLE_ID)) {
    const style = doc.createElement('style');
    style.id = PHONE_STYLE_ID;
    style.textContent = PHONE_CSS;
    (doc.head || doc.documentElement).appendChild(style);
  }
  // Table cells keep a short token whole and let a word over 30 characters break, as the GUI's own tables do.
  if (doc.body) keepTokens(doc.body);
  fitTables(doc);
  fitZoom(doc);
}

// The width a picture was drawn for: a screenshot's pixels, a diagram's width (or its viewBox).
function pictureWidth(pic: Element): number {
  if (pic.tagName.toLowerCase() === 'img') return (pic as HTMLImageElement).naturalWidth || 0;
  const width = parseFloat(pic.getAttribute('width') || '');
  if (width > 0 && !/%$/.test(pic.getAttribute('width') || '')) return width;
  const box = (pic.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  return box.length === 4 && box[2] > 0 ? box[2] : 0;
}

// A tap on a diagram or screenshot shows it larger: its own width, at least one and a half and at most three times
// the column (twice when its width is unknown), in a box that scrolls sideways; a second tap puts it back. No button
// and no line of text: the picture itself is the switch.
// The frame runs no script, and WebKit (every iPhone browser) runs no listener the GUI adds to a node inside it
// either, so the switch is the browser's own: the picture is wrapped in a <label> for a hidden checkbox put before
// it, a tap ticks or clears the box, and the CSS above draws the picture by the box. The GUI's ResizeObserver then
// resizes the frame. A picture inside a link is left alone; running again changes nothing more but the width.
export function fitZoom(doc: Document) {
  doc.querySelectorAll('figure').forEach((figure, i) => {
    let hit = figure.querySelector(`.${ZOOM_HIT_CLASS}`) as HTMLElement | null;
    if (!hit) {
      const pic = figure.querySelector('svg, img');
      if (!pic || pic.closest('a') || pic.closest('label')) return;
      const box = doc.createElement('input');
      box.type = 'checkbox';
      box.className = ZOOM_CLASS;
      box.id = `${ZOOM_CLASS}-${i}`;
      box.setAttribute('aria-label', '그림 크게 보기');
      const label = doc.createElement('label');
      label.className = ZOOM_HIT_CLASS;
      label.htmlFor = box.id;
      pic.replaceWith(box, label);
      label.appendChild(pic);
      hit = label;
    }
    // A screenshot's own width is known once it is decoded, so this runs again whenever the frame is fitted.
    const pic = hit.firstElementChild;
    const natural = pic ? pictureWidth(pic) : 0;
    if (natural) hit.style.setProperty('--dougle-natural', `${Math.round(natural)}px`);
  });
}

// The frame takes the height of its content, again whenever it changes (an image decoded, the width changed, a
// picture shown larger or back). The document's own box is measured, which also shrinks: the frame's scrollHeight
// never falls below the frame's present height.
export function fitFrame(frame: HTMLIFrameElement): number {
  const doc = frame.contentDocument;
  if (!doc || !doc.documentElement) return 0;
  const box = doc.documentElement.getBoundingClientRect().height;
  const height = Math.ceil(box > 0 ? Math.max(box, doc.body ? doc.body.getBoundingClientRect().bottom : 0)
    : Math.max(doc.documentElement.scrollHeight, doc.body ? doc.body.scrollHeight : 0));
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
