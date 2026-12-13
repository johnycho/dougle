import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { highlightParts, MARK_CLASS, reveal, searchWords, stickyOffset, textRanges } from '../lib/highlight';
import { tokenParts } from '../lib/markdown';
import { CloseIcon, NextIcon, PrevIcon, SearchIcon } from './ui';

// A list cell's text with the search words marked; `tokens` keeps the cell rule of `tok` (short joined words whole,
// very long ones breakable). The text is cut into strings and <mark> elements: nothing is read as HTML.
export function Hl({ text, words, tokens = true }: { text: string | null | undefined; words: string[]; tokens?: boolean }): ReactNode {
  const value = String(text ?? '');
  const pieces = tokens ? tokenParts(value) : [{ text: value, cls: '' }];
  return <>{pieces.map(({ text: t, cls }, i) => {
    const inner = words.length
      ? highlightParts(t, words).map((p, j) => p.mark ? <mark key={j} className={MARK_CLASS}>{p.text}</mark> : <Fragment key={j}>{p.text}</Fragment>)
      : t;
    return cls ? <span key={i} className={cls}>{inner}</span> : <Fragment key={i}>{inner}</Fragment>;
  })}</>;
}

// Under a list row whose shown text does not hold every word: the server's line of where they are (an issue's text,
// a run's result or step), marked the same way.
export function Snippet({ text, words }: { text?: string; words: string[] }) {
  return text ? <span className="search-snippet" data-snippet=""><Hl text={text} words={words} tokens={false} /></span> : null;
}

export const FIND_DELAY_MS = 150;

// The search bar of a detail page (an issue, a run): the field (filled with the list's words), where the current
// match is among them ('3/12곳', '없음' for none), previous and next, and × to clear. The words go to `onChange`
// 150ms after the typing stops, an emptied field at once; Enter goes to the next match (or sends new words at once),
// Shift+Enter to the previous one. The bar stays at the top of the screen (app.css) and is not searched itself.
export function FindBar({ value, onChange, count, index, onMove, label }: {
  value: string; onChange: (q: string) => void; count: number; index: number; onMove: (step: number) => void; label: string;
}) {
  const [text, setText] = useState(value);
  const last = useRef(value.trim());
  const send = useRef(onChange);
  send.current = onChange;
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const q = text.trim();
    if (q === last.current) return;
    if (!q) { last.current = ''; send.current(''); return; }
    const timer = window.setTimeout(() => { last.current = text.trim(); send.current(last.current); }, FIND_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [text]);
  const key = (ev: KeyboardEvent<HTMLInputElement>) => {
    if (ev.key !== 'Enter' || ev.nativeEvent.isComposing) return;
    ev.preventDefault();
    const q = text.trim();
    if (q !== last.current) { last.current = q; send.current(q); return; }
    onMove(ev.shiftKey ? -1 : 1);
  };
  const clear = () => { setText(''); last.current = ''; send.current(''); field.current?.focus(); };
  const where = count ? `${index + 1}/${count}곳` : '없음';
  return (
    <div className="find-bar" role="search" data-find-skip="">
      <div className="find-field">
        <SearchIcon />
        <input ref={field} type="search" value={text} onChange={ev => setText(ev.target.value)} onKeyDown={key} aria-label={label}
          placeholder="이 화면에서 찾기" autoComplete="off" enterKeyHint="search" />
        {value ? <span className="find-count" data-find-count="" aria-live="polite" title={count ? `검색어 ${count}곳 중 ${index + 1}번째` : '찾은 곳 없음'}>{where}</span> : null}
      </div>
      <button type="button" className="icon-btn sm" data-find-prev="" aria-label="이전 검색어" title="이전 (Shift+Enter)" disabled={!count} onClick={() => onMove(-1)}><PrevIcon /></button>
      <button type="button" className="icon-btn sm" data-find-next="" aria-label="다음 검색어" title="다음 (Enter)" disabled={!count} onClick={() => onMove(1)}><NextIcon /></button>
      <button type="button" className="icon-btn sm" data-find-clear="" aria-label="검색어 지우기" title="검색어 지우기" disabled={!text} onClick={clear}><CloseIcon /></button>
    </div>
  );
}

// The browser's highlight registry (CSS Custom Highlight API); absent in older browsers and in tests, where the
// matches are still counted and scrolled to.
type HighlightCtor = new (...ranges: Range[]) => { priority: number };
const registry = () => {
  const css = (globalThis as { CSS?: { highlights?: Map<string, unknown> } }).CSS;
  const ctor = (globalThis as { Highlight?: HighlightCtor }).Highlight;
  return css?.highlights && ctor ? { map: css.highlights, Ctor: ctor } : null;
};
export const RANGE_MARK = 'dougle-hl';
export const RANGE_CURRENT = 'dougle-hl-current';

// The matches of `q` on a page React draws and redraws (a run, live while it runs): marked with highlight ranges, so
// the page's own nodes, and what its copy buttons copy, stay as they are. Content that arrives or changes is
// searched again (the current match kept where it can be); the first match is scrolled to once it is there.
export function useRangeFind(root: RefObject<HTMLElement>, q: string) {
  const [shown, setShown] = useState({ count: 0, index: 0 });
  const s = useRef({ ranges: [] as Range[], index: 0, scrolled: false }).current;
  const paint = () => {
    const reg = registry();
    if (!reg) return;
    if (!s.ranges.length) { reg.map.delete(RANGE_MARK); reg.map.delete(RANGE_CURRENT); return; }
    reg.map.set(RANGE_MARK, new reg.Ctor(...s.ranges));
    const current = new reg.Ctor(s.ranges[s.index]);
    current.priority = 1;
    reg.map.set(RANGE_CURRENT, current);
  };
  const collect = () => {
    s.ranges = root.current ? textRanges(root.current, searchWords(q)) : [];
    s.index = Math.min(s.index, Math.max(0, s.ranges.length - 1));
    paint();
    setShown({ count: s.ranges.length, index: s.index });
    if (!s.scrolled && s.ranges.length) { s.scrolled = true; reveal(s.ranges[s.index], stickyOffset()); }
  };
  useEffect(() => {
    s.index = 0;
    s.scrolled = false;
    collect();
    if (!q || !root.current || typeof MutationObserver === 'undefined') return () => { s.ranges = []; paint(); };
    let timer = 0;
    const watch = new MutationObserver(() => { window.clearTimeout(timer); timer = window.setTimeout(collect, 120); });
    watch.observe(root.current, { subtree: true, childList: true, characterData: true });
    return () => { watch.disconnect(); window.clearTimeout(timer); s.ranges = []; paint(); };
  }, [q]);
  const move = (step: number) => {
    const n = s.ranges.length;
    if (!n) return;
    s.index = (s.index + step + n) % n;
    paint();
    setShown({ count: n, index: s.index });
    reveal(s.ranges[s.index], stickyOffset());
  };
  return { ...shown, move };
}
