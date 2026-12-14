import { local, token } from './api';
import { keepTokens } from './markdown';
import { fitTables, NARROW_ATTR } from './tables';

// An issue as the server lists it from Confluence (GET /api/magazine): a child page of the magazine's parent page.
export interface Issue {
  id: string;
  title: string;
  // From the page title "<date> <title>" and the page's signature; null when the page does not say.
  date: string | null;
  no: number | null;
  version: number;
  created: string;
  updated: string;
  // The page on Confluence.
  url: string;
  // With ?q=, for an issue found by words its title lacks: a line of its text around them.
  snippet?: string;
}
// The next issue the magazine's parent page announces (its "다음 매거진 예정" section): plain text, never HTML.
export interface NextIssue {
  title: string;
  description: string | null;
}
export interface MagazineState {
  // false until the settings file and the Keychain token are there; `reason` says which is missing.
  configured: boolean;
  reason: string | null;
  issues: Issue[];
  // null without an announcement, or when the parent page could not be read (the list stays); absent from an older server.
  next?: NextIssue | null;
  // With ?q=: the words searched and how many issues could be matched by their title only (their HTML unread).
  q?: string;
  unsearched?: number;
  // Confluence failed this time; with `stale` the list is the last one received.
  error: string | null;
  stale: boolean;
  parent?: string;
  service: string;
  config: string;
}

export const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

// Where the frame loads an issue from. A page at its own address resolves its "#s3" links against itself, so
// in-page links move within the issue; inline HTML (srcdoc) would resolve them against the GUI's address.
// A frame sends no header, so an access token goes in the query (the server reads it for GET requests).
export function issueSrc(id: string): string {
  const path = local(`/api/magazine/${encodeURIComponent(id)}`);
  return token() ? `${path}?token=${encodeURIComponent(token())}` : path;
}

// The server answers JSON instead of the page (an issue gone meanwhile, a bad token): its error code.
export function frameError(doc: Document): string | null {
  if (!doc.contentType || doc.contentType === 'text/html') return null;
  try {
    const data = JSON.parse(doc.body ? doc.body.textContent || '' : '');
    return typeof data.error === 'string' ? data.error : 'magazine_not_found';
  } catch (_) { return 'magazine_not_found'; }
}

// The GUI address of an issue: #/magazine/<page id>.
// With search words, the issue page opens with them in its search bar (`?q=`).
export const issuePath = (issue: { id: string }, q = '') => `#/magazine/${encodeURIComponent(issue.id)}${q ? `?q=${encodeURIComponent(q)}` : ''}`;

// The issue an address names: a page id, or (an address from before the magazine moved to Confluence,
// #/magazine/2026-12-11_재고실사) the issue of that date.
export function findIssue(issues: Issue[], route: string): Issue | undefined {
  let plain = route;
  try { plain = decodeURIComponent(route); } catch (_) { /* as written */ }
  if (/^\d+$/.test(plain)) return issues.find(i => i.id === plain);
  const date = plain.slice(0, 10);
  return isDate(date) ? issues.find(i => i.date === date) : undefined;
}

// The line above an issue page: its date alone. The number (`no`, from an older title or header) is never shown;
// headers no longer carry one ("✦ dougle 매거진 · 2026-12-13").
export const issueLabel = (issue: Issue) => issue.date || '';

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
// narrow as its text, see lib/tables.ts) and a table wider than the screen scrolls sideways inside its own box, its
// cut-off right edge showing there is more; a diagram or screenshot takes the full width, and a tap on it opens it
// alone in a new tab (see `linkFigures`). `:root` puts these rules above the issue's own.
// At every width the issue's own page never scrolls inside the frame (`overflow:hidden` on its root): the frame is
// as tall as the issue (see `fitFrame`), and a frame left with even a pixel to scroll takes a wheel turn or a swipe
// that starts over it, moves that pixel and drops the rest, so the GUI page stops (each time the direction changes).
// A wide table or code block still scrolls sideways in its own box.
// At every width a table cell starts at its top, as in the GUI's own tables: a cell spanning several rows (rowspan)
// shows its text on the first line instead of in the middle of the span, whatever the issue's own style leaves to the
// browser (whose default is the middle). Horizontal alignment stays the issue's.
export const PHONE_STYLE_ID = 'dougle-phone';
export const FIGURE_LINK_CLASS = 'dougle-figure';
export const PHONE_CSS = `
:root{-webkit-text-size-adjust:100%;text-size-adjust:100%;overflow:hidden}
:root th,:root td{vertical-align:top}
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
:root a.${FIGURE_LINK_CLASS}{display:block;cursor:zoom-in;text-decoration:none;color:inherit}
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
}

// The address of an issue's picture page: the issue page's own address (GUI path prefix and token included) with
// /figure/<n>, n counting the issue's <figure> elements in document order from 0, as the server does.
export function figureUrl(pageUrl: string, n: number): string {
  const url = new URL(pageUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/figure/${n}`;
  url.hash = '';
  return url.href;
}

// A tap on a diagram or screenshot opens that picture alone in a new tab, where the browser's pinch zoom enlarges
// it; no button and no line of text. The frame runs no script, and WebKit (every iPhone browser) runs no listener the
// GUI adds to a node inside it either, so the picture is wrapped in an ordinary link (target _blank; the frame's
// sandbox allows popups that leave it). A screenshot is a data: image, which a browser does not open as an address,
// so the server gives each picture a page of its own. A picture already inside a link stays that link; running
// again adds nothing.
export function linkFigures(doc: Document, pageUrl: string) {
  doc.querySelectorAll('figure').forEach((figure, n) => {
    const pic = figure.querySelector('svg, img');
    if (!pic || pic.closest('a')) return;
    const link = doc.createElement('a');
    link.className = FIGURE_LINK_CLASS;
    link.href = figureUrl(pageUrl, n);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', `그림 ${n + 1} 새 탭에서 크게 보기`);
    pic.replaceWith(link);
    link.appendChild(pic);
  });
}

// The frame takes the height of its content, again whenever it changes (an image decoded, the width changed, a
// picture shown larger or back). The document's own box is measured, which also shrinks: the frame's scrollHeight
// never falls below the frame's present height. The GUI sizes boxes with their border (`box-sizing: border-box`),
// so the frame's border and padding are added: without them the issue had 2px less than its height and scrolled
// those 2px inside the frame (see PHONE_CSS). Returns the frame's height, 0 when there is nothing to measure.
export function fitFrame(frame: HTMLIFrameElement): number {
  const doc = frame.contentDocument;
  if (!doc || !doc.documentElement) return 0;
  const box = doc.documentElement.getBoundingClientRect().height;
  const content = box > 0 ? Math.max(box, doc.body ? doc.body.getBoundingClientRect().bottom : 0)
    : Math.max(doc.documentElement.scrollHeight, doc.body ? doc.body.scrollHeight : 0);
  if (!content) return 0;
  const height = Math.ceil(content + frameEdges(frame));
  const next = `${height}px`;
  if (frame.style.height !== next) frame.style.height = next;
  return height;
}

// The frame's top and bottom border and padding when its height includes them (border-box), else 0.
export function frameEdges(frame: HTMLElement): number {
  const style = frame.ownerDocument.defaultView?.getComputedStyle(frame);
  if (!style || style.boxSizing !== 'border-box') return 0;
  return [style.borderTopWidth, style.borderBottomWidth, style.paddingTop, style.paddingBottom]
    .reduce((sum, v) => sum + (parseFloat(v) || 0), 0);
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
