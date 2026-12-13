// ---- search highlight ---------------------------------------------------------
// Every word of a search (split at spaces, any case, at most eight like the server's search) is marked where it
// appears. The words are plain text, never a pattern; overlapping and touching matches become one mark.
// Lists draw the marks as React <mark> elements (see components/Highlight.tsx); an issue's page in its frame gets
// <mark> elements put into its text nodes (`markTree`); a run's page, drawn and redrawn by React while it runs, is
// marked with the browser's highlight ranges instead, which leave the page's nodes untouched (`textRanges`).

export const MAX_WORDS = 8;
export const MARK_CLASS = 'hl';
export const CURRENT_CLASS = 'hl-current';

// The mark colours, the same as app.css's --mark-* tokens (a test holds them equal): a soft yellow, and an orange
// for the match the search bar is on, readable in both themes. An issue's frame cannot read the GUI's tokens, so
// it gets these values in a style of its own.
export const MARK_COLORS = {
  light: { bg: '#ffe28a', fg: '#151826', currentBg: '#ffb547', currentFg: '#151826' },
  dark: { bg: '#5e4a12', fg: '#fff3cf', currentBg: '#e0a030', currentFg: '#0f1218' },
};
export const FRAME_MARK_ID = 'dougle-find';
const markRules = (scope: string, c: typeof MARK_COLORS.light) =>
  `${scope} mark.${MARK_CLASS}{background:${c.bg};color:${c.fg}}${scope} mark.${MARK_CLASS}.${CURRENT_CLASS}{background:${c.currentBg};color:${c.currentFg};outline:2px solid ${c.currentBg}}`;
export const FRAME_MARK_CSS = `mark.${MARK_CLASS}{border-radius:3px;padding:0 1px;-webkit-box-decoration-break:clone;box-decoration-break:clone}`
  + markRules(':root', MARK_COLORS.light) + markRules(':root[data-theme="dark"]', MARK_COLORS.dark);

export function searchWords(q: string | null | undefined): string[] {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  return [...new Set(words)].slice(0, MAX_WORDS);
}

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');

// The [start, end) places of the words in `text`, in order, overlaps and neighbours merged.
export function matchRanges(text: string, words: string[]): [number, number][] {
  if (!text || !words.length) return [];
  const found: [number, number][] = [];
  // Each word on its own, so a shorter word inside a longer match ("수" in "수량") still counts where it differs.
  for (const word of words) {
    const one = new RegExp(escape(word), 'gi');
    for (let m = one.exec(text); m; m = one.exec(text)) {
      found.push([m.index, m.index + m[0].length]);
      if (!m[0].length) one.lastIndex++;
    }
  }
  found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: [number, number][] = [];
  for (const [s, e] of found) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  return merged;
}

export interface Part { text: string; mark: boolean }
// `text` cut into marked and unmarked parts, in order; one unmarked part when nothing matches.
export function highlightParts(text: string, words: string[]): Part[] {
  const ranges = matchRanges(text, words);
  if (!ranges.length) return [{ text, mark: false }];
  const parts: Part[] = [];
  let at = 0;
  for (const [s, e] of ranges) {
    if (s > at) parts.push({ text: text.slice(at, s), mark: false });
    parts.push({ text: text.slice(s, e), mark: true });
    at = e;
  }
  if (at < text.length) parts.push({ text: text.slice(at), mark: false });
  return parts;
}

// Text that is not read as the page's words: scripts, styles, form fields, buttons, pictures drawn as SVG, the
// search bar itself (`data-find-skip`) and marks already put in.
const SKIP = 'script, style, noscript, template, textarea, input, select, button, svg, [data-find-skip]';

function textNodes(root: Node, skipMarks: boolean): Text[] {
  const doc = root.ownerDocument || (root as Document);
  const nodes: Text[] = [];
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */, {
    acceptNode: node => {
      const parent = (node as Text).parentElement;
      if (!parent || !(node as Text).data.trim()) return 2; // FILTER_REJECT
      if (parent.closest(SKIP)) return 2;
      if (skipMarks && parent.closest(`mark.${MARK_CLASS}`)) return 2;
      return 1; // FILTER_ACCEPT
    },
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  return nodes;
}

// Puts a <mark class="hl"> around every match in the text nodes under `root` (headings, tables and links included;
// attributes, scripts and styles never) and returns the marks in document order. Only text nodes are split.
export function markTree(root: Node, words: string[]): HTMLElement[] {
  unmarkTree(root);
  if (!words.length) return [];
  const doc = root.ownerDocument || (root as Document);
  const marks: HTMLElement[] = [];
  for (const node of textNodes(root, true)) {
    const ranges = matchRanges(node.data, words);
    if (!ranges.length) continue;
    const frag = doc.createDocumentFragment();
    let at = 0;
    for (const [s, e] of ranges) {
      if (s > at) frag.appendChild(doc.createTextNode(node.data.slice(at, s)));
      const mark = doc.createElement('mark');
      mark.className = MARK_CLASS;
      mark.textContent = node.data.slice(s, e);
      frag.appendChild(mark);
      marks.push(mark);
      at = e;
    }
    if (at < node.data.length) frag.appendChild(doc.createTextNode(node.data.slice(at)));
    node.replaceWith(frag);
  }
  return marks;
}

// Takes the marks out again, leaving the text as it was (neighbouring text nodes joined).
export function unmarkTree(root: Node) {
  const marks = (root as Element | Document).querySelectorAll?.(`mark.${MARK_CLASS}`) || [];
  const parents = new Set<Node>();
  marks.forEach(mark => {
    const parent = mark.parentNode;
    if (!parent) return;
    parent.replaceChild((mark.ownerDocument as Document).createTextNode(mark.textContent || ''), mark);
    parents.add(parent);
  });
  parents.forEach(p => p.normalize());
}

// The matches under `root` as ranges, in document order, the page's nodes left as they are.
export function textRanges(root: Node, words: string[]): Range[] {
  if (!words.length) return [];
  const doc = root.ownerDocument || (root as Document);
  const ranges: Range[] = [];
  for (const node of textNodes(root, false)) {
    for (const [s, e] of matchRanges(node.data, words)) {
      const range = doc.createRange();
      range.setStart(node, s);
      range.setEnd(node, e);
      ranges.push(range);
    }
  }
  return ranges;
}

// A match brought into view: every box that scrolls on its own (the progress log) moves it to its middle, a closed
// <details> around it opens, and the page scrolls it below the sticky bars (`offset` pixels from the top) with a
// third of the free height above it. `frameTop` is the frame's top for a match inside an issue's frame.
export function reveal(target: Range | Element, offset: number, frameTop = 0) {
  // A Range of the issue's frame is not an instance of this window's Range, so it is told by its fields.
  const start = 'startContainer' in target ? target.startContainer : target;
  const element = (start.nodeType === 1 ? start : start.parentElement) as Element | null;
  if (!element) return;
  for (let d = element.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])') || null) d.setAttribute('open', '');
  // A page without layout (tests) has nothing to measure.
  if (typeof target.getBoundingClientRect !== 'function') return;
  const view = element.ownerDocument.defaultView;
  for (let box = element.parentElement; box && box !== element.ownerDocument.body; box = box.parentElement) {
    const style = view ? view.getComputedStyle(box) : null;
    if (!style) continue;
    const rect = target.getBoundingClientRect();
    const outer = box.getBoundingClientRect();
    if (/(auto|scroll)/.test(style.overflowY) && box.scrollHeight > box.clientHeight) box.scrollTop += rect.top - outer.top - (box.clientHeight - rect.height) / 2;
    // A wide table that scrolls sideways (on a phone) brings a match in a hidden column into its box.
    if (/(auto|scroll)/.test(style.overflowX) && box.scrollWidth > box.clientWidth) box.scrollLeft += rect.left - outer.left - (box.clientWidth - rect.width) / 2;
  }
  const rect = target.getBoundingClientRect();
  const free = Math.max(0, window.innerHeight - offset);
  const top = window.scrollY + frameTop + rect.top - offset - Math.min(free / 3, 120);
  const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: Math.max(0, Math.round(top)), behavior: still ? 'auto' : 'smooth' });
}

// The height the sticky bars take at the top of the page: the phone's top bar and a stuck search bar.
export function stickyOffset(): number {
  const bar = document.querySelector('.topbar');
  const find = document.querySelector('.find-bar, .search-bar');
  const h = (el: Element | null) => (el ? el.getBoundingClientRect().height : 0);
  return h(bar) + h(find) + 8;
}

// ---- the search carried back to a list -------------------------------------------------------------
// A search changed on a detail page (an issue, a run) is the list's search when the user goes back: the list opened
// with the words it had (`from`) shows the detail's words (`to`) instead, once (the list drops it when drawn).
const carried: Record<string, { from: string; to: string } | undefined> = {};
export function carrySearch(list: string, from: string, to: string) {
  carried[list] = from === to ? undefined : { from, to };
}
export function carriedSearch(list: string, q: string): string {
  const c = carried[list];
  return c && c.from === q ? c.to : q;
}
export function dropCarried(list: string) { carried[list] = undefined; }
