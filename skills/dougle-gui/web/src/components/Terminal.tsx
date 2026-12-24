import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type Ref } from 'react';
import type { ToolStatus } from '../lib/toolSteps';

// One line of a run's progress log. `kind` picks its colour: a tool call, an error, something skipped or refused,
// an approval or answer, the end of the run.
export type StepKind = 'tool' | 'err' | 'skip' | 'ok' | 'done';
export interface Step { kind: StepKind; tag: string; text: string; at?: number; title?: string; toolStatus?: ToolStatus | 'missing' }

const TOOL_LABEL = {
  running: '진행 중', error: '실패', empty: '검색 결과 없음', missing: '결과 미확인',
};

// A terminal's clock: 14:05:09 in local time.
export function termClock(at: number): string {
  const d = new Date(at * 1000);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
}

// Whether long lines wrap (the default) or stay on one line and scroll sideways: one choice per browser, kept in
// localStorage. A browser that refuses storage still switches; the choice is then lost on reload.
export const WRAP_KEY = 'dougle-gui-terminal-wrap';
export function savedWrap(): boolean {
  try { return localStorage.getItem(WRAP_KEY) !== 'off'; } catch (_) { return true; }
}
function saveWrap(on: boolean) {
  try { localStorage.setItem(WRAP_KEY, on ? 'on' : 'off'); } catch (_) { /* storage refused: the choice lasts for this page */ }
}

// The window's size, set by dragging its corner: `w` the whole width, `h` the log's height, in px. One size per
// browser (localStorage), shared live by every terminal on the page; nothing saved means the default, 120 columns
// by 30 lines.
export interface TermSize { w?: number; h?: number }
export const SIZE_KEY = 'dougle-gui-terminal-size';
const SIZE_EVENT = 'dougle-terminal-size';
// The font is 12px monospace with a 1.4 line height: a column is about 7.2px and a line 16.8px; the window adds
// 26px of padding and border across and the log 16px of padding down. The default is 120 columns by 30 lines
// (a log of about 890 × 520px, 1.7:1, like the macOS Terminal window it is measured on), as app.css draws it
// when no size is kept; a narrower page shrinks it at the same shape.
const COL = 7.2, LINE = 16.8;
export const DEFAULT_COLS = 120, DEFAULT_LINES = 30;
export const DEFAULT_SIZE = { w: Math.round(DEFAULT_COLS * COL + 26), h: Math.round(DEFAULT_LINES * LINE + 16) };
export const MIN_SIZE = { w: Math.round(40 * COL + 26), h: Math.round(6 * LINE + 16) };
export function clampSize(size: TermSize, max: { w: number; h: number }): TermSize {
  const fit = (v: number | undefined, lo: number, hi: number) => v === undefined || !Number.isFinite(v) ? undefined
    : Math.round(Math.min(Math.max(v, lo), Math.max(lo, hi)));
  return { w: fit(size.w, MIN_SIZE.w, max.w), h: fit(size.h, MIN_SIZE.h, max.h) };
}
export function savedSize(): TermSize {
  try {
    const data = JSON.parse(localStorage.getItem(SIZE_KEY) || '{}');
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
    return { w: num(data && data.w), h: num(data && data.h) };
  } catch (_) { return {}; }
}
function saveSize(size: TermSize) {
  try {
    if (size.w === undefined && size.h === undefined) localStorage.removeItem(SIZE_KEY);
    else localStorage.setItem(SIZE_KEY, JSON.stringify(size));
  } catch (_) { /* storage refused: the size lasts for this page */ }
}
// On a phone the window is as wide as the page; only its height changes.
const phone = () => typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 640px)').matches;

const RESET_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2.5" y="3.5" width="11" height="9" rx="1.5" /><path d="M5.5 6.5h5M5.5 9.5h3" />
  </svg>
);
const GRIP_ICON = (
  <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
    <path d="M11 4L4 11M11 7.5L7.5 11" />
  </svg>
);

const WRAP_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2 4h12M2 8h9.5a2.25 2.25 0 0 1 0 4.5H8M9.5 11l-1.5 1.5L9.5 14M2 12h3" />
  </svg>
);

// The progress log drawn as a terminal window, always open: dark in both themes, monospace, 120 columns by 30 lines
// wider than tall like a macOS Terminal window by default (narrower when the page is), resizable from its corner, the time and
// prompt dimmed, the kind of each line in its colour. Past its height it scrolls down; the run box keeps it at the
// bottom while lines arrive.
export function Terminal({ steps, logRef }: { steps: Step[]; logRef?: Ref<HTMLDivElement> }) {
  const [wrap, setWrap] = useState(savedWrap);
  const [size, setSize] = useState<TermSize>(savedSize);
  const term = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const self = useRef({});
  const toggle = () => { setWrap(on => { saveWrap(!on); return !on; }); };
  // Another terminal on the page was resized or reset: take the same size.
  useEffect(() => {
    const follow = (ev: Event) => {
      const { from, size: next } = (ev as CustomEvent).detail || {};
      if (from !== self.current) setSize(next || {});
    };
    window.addEventListener(SIZE_EVENT, follow);
    return () => window.removeEventListener(SIZE_EVENT, follow);
  }, []);
  const share = (next: TermSize) => {
    saveSize(next);
    window.dispatchEvent(new CustomEvent(SIZE_EVENT, { detail: { from: self.current, size: next } }));
  };
  const limits = () => ({
    w: term.current?.parentElement?.clientWidth || Infinity,
    h: Math.max(MIN_SIZE.h, Math.round((window.innerHeight || 800) * 0.85)),
  });
  // The size now on screen (or the default where it is not measured), as the start of a drag or a key step.
  const current = () => {
    const log = term.current?.querySelector('.steps') as HTMLElement | null;
    return { w: term.current?.offsetWidth || size.w || DEFAULT_SIZE.w, h: log?.offsetHeight || size.h || DEFAULT_SIZE.h };
  };
  // `w` or `h` left out keeps that side as it is; on a phone the width always stays.
  const resize = (w: number | undefined, h: number | undefined, keep: boolean) => {
    const next = clampSize({ w: phone() || w === undefined ? size.w : w, h: h === undefined ? size.h : h }, limits());
    setSize(next);
    if (keep) share(next);
    return next;
  };
  const down = (ev: PointerEvent<HTMLButtonElement>) => {
    ev.preventDefault();
    try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch (_) { /* not every pointer can be captured */ }
    drag.current = { x: ev.clientX, y: ev.clientY, ...current() };
  };
  const move = (ev: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    if (start) resize(start.w + ev.clientX - start.x, start.h + ev.clientY - start.y, false);
  };
  const up = (ev: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    if (!start) return;
    drag.current = null;
    resize(start.w + ev.clientX - start.x, start.h + ev.clientY - start.y, true);
  };
  // The corner also moves with the arrow keys: a column group across, a line down.
  const key = (ev: KeyboardEvent<HTMLButtonElement>) => {
    const step: Record<string, [number, number]> = { ArrowLeft: [-8 * COL, 0], ArrowRight: [8 * COL, 0], ArrowUp: [0, -LINE], ArrowDown: [0, LINE] };
    const by = step[ev.key];
    if (!by) return;
    ev.preventDefault();
    const now = current();
    resize(by[0] ? now.w + by[0] : undefined, by[1] ? now.h + by[1] : undefined, true);
  };
  const reset = () => { setSize({}); share({}); };
  const style = {
    ...(size.w !== undefined ? { '--term-w': `${size.w}px` } : {}),
    ...(size.h !== undefined ? { '--term-h': `${size.h}px` } : {}),
  } as CSSProperties;
  return (
    <div className="term" ref={term} data-wrap={wrap ? 'on' : 'off'} data-sized={size.h !== undefined ? 'h' : undefined} style={style}>
      <div className="term-bar">
        <span className="term-dots" aria-hidden="true"><i /><i /><i /></span><span className="term-name">dougle</span>
        <button type="button" className="term-btn term-wrap" aria-pressed={wrap} aria-label="줄바꿈"
          title={wrap ? '줄바꿈 켜짐: 누르면 한 줄로 보고 좌우로 스크롤합니다' : '줄바꿈 꺼짐: 누르면 긴 줄을 줄바꿈합니다'}
          onClick={toggle}>{WRAP_ICON}</button>
        <button type="button" className="term-btn term-reset" aria-label="기본 크기" title={`기본 크기(${DEFAULT_COLS}열 × ${DEFAULT_LINES}줄)로 되돌립니다`}
          onClick={reset}>{RESET_ICON}</button>
      </div>
      <div className="steps" ref={logRef} role="log" aria-live="off" aria-label="진행 과정" tabIndex={0}>
        {steps.map((s, i) => (
          <div key={i} className={`line ${s.kind}`} title={s.title || undefined} data-tool-status={s.toolStatus}>
            <span className="ts">{s.at ? termClock(s.at) : ''}</span><span className="ps">$</span>
            <span className="tag">{s.tag}</span>{s.text ? ` ${s.text}` : ''}
            {s.toolStatus && s.toolStatus !== 'success' && <span className="tool-status"> {TOOL_LABEL[s.toolStatus]}</span>}
          </div>
        ))}
      </div>
      <button type="button" className="term-grip" aria-label="터미널 크기 조절" title="끌어서 크기를 조절합니다(방향키로도 조절할 수 있습니다)"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key}>{GRIP_ICON}</button>
    </div>
  );
}
