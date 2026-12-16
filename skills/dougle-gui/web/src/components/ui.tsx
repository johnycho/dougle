import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { errorCode, message, type Err } from '../lib/api';
import { FRESH, MARKS, PROVENANCE, STATE, STATUS_ICON, STATUS_LABEL, statusText, type Label } from '../lib/labels';
import { keepTokens, markdownBody, tokenParts } from '../lib/markdown';
import { fitTables } from '../lib/tables';
import type { Run } from '../lib/types';

export function ErrorBox({ err }: { err: Err }) {
  return <div className="notice bad">{message(errorCode(err))}</div>;
}

// An answer's Markdown. The HTML is drawn by the safe renderer; cells of its tables keep short tokens whole and short
// value columns stay narrow.
export function Markdown({ text }: { text: string | null | undefined }) {
  const ref = useRef<HTMLDivElement>(null);
  const html = markdownBody(text);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    keepTokens(box);
    fitTables(box);
  }, [html]);
  return <div className="md" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />;
}

// Text in a table cell: a short word joined by - / . : stays whole, a word longer than 30 characters may break.
export function tok(text: string | number | null | undefined): ReactNode {
  const parts = tokenParts(String(text ?? ''));
  if (parts.length === 1 && !parts[0].cls) return parts[0].text;
  return parts.map(({ text: t, cls }, i) => (cls ? <span key={i} className={cls}>{t}</span> : <Fragment key={i}>{t}</Fragment>));
}

// Each list table goes into its own box that scrolls sideways when the table is wider than the page.
// On a phone a table with a header row is drawn as cards instead (app.css): the header row is hidden, so every
// cell carries its column's name, and the column marked `data-card="main"` becomes the card's first line. The meta
// line under it goes time, type, state (`data-card="time"`, `"type"`, `"state"`), then the other columns in table order.
// `box` adds classes to that box (a height limit with the header row kept in view, for one).
export function ListTable({ className = '', box = '', children }: { className?: string; box?: string; children: ReactNode }) {
  const ref = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => { if (ref.current) labelCells(ref.current); });
  return <div className={`table-scroll${box ? ' ' + box : ''}`}><table ref={ref} className={`list${className ? ' ' + className : ''}`}>{children}</table></div>;
}

// A header cell's `data-label` replaces its text as the name (empty for a select-all box or a time shown bare);
// `data-card` (main, check, time, type, state) goes to the cells of its column. A cell with nothing to say (no text
// or a lone '-', and no control) is marked `data-empty`, and a card leaves it out. A cell spanning several columns
// (a row of details under a row) belongs to no column.
export function labelCells(table: HTMLTableElement) {
  const heads = Array.from(table.tHead?.rows[0]?.cells || []);
  if (!heads.length) return;
  Array.from(table.tBodies).forEach(body => Array.from(body.rows).forEach(row => Array.from(row.cells).forEach((cell, i) => {
    const head = heads[i];
    if (!head || cell.colSpan > 1) return;
    cell.dataset.label = head.dataset.label ?? (head.textContent || '').trim();
    if (head.dataset.card) cell.dataset.card = head.dataset.card;
    else delete cell.dataset.card;
    if (/^-?$/.test((cell.textContent || '').trim()) && !cell.querySelector('input, button, select, img')) cell.dataset.empty = '';
    else delete cell.dataset.empty;
  })));
}

export function Chip({ label: [label, cls, tip], suffix = '' }: { label: Label; suffix?: string }) {
  return <span className={`chip ${cls}`} title={tip}>{label + suffix}</span>;
}
export function FreshChip({ value, count }: { value: string; count?: number }) {
  return <Chip label={FRESH[value] || [value, '', '']} suffix={count !== undefined ? ' ' + count : ''} />;
}
export function ProvenanceChip({ value }: { value?: string }) {
  const kinds = String(value || 'unknown').split(/\s*\/\s*/);
  return <>{kinds.map((k, i) => <Chip key={i} label={PROVENANCE[k] || [k, '', '']} />)}</>;
}
export function StateChip({ value }: { value: string }) { return <Chip label={STATE[value] || [value, '', '']} />; }
export const MarkChip = ({ imported }: { imported?: boolean }) => <Chip label={imported ? MARKS.imported : MARKS.local} />;

function LegendRows({ table }: { table: Record<string, Label> }) {
  return <>{Object.values(table).map(([label, cls, tip]) => <tr key={label}><td><Chip label={[label, cls, tip]} /></td><td>{tok(tip)}</td></tr>)}</>;
}
export function Legend({ kind }: { kind: 'source' | 'knowledge' }) {
  const parts: [string, Record<string, Label>][] = kind === 'source'
    ? [['소스 상태', STATE], ['출처', { local: MARKS.local, imported: MARKS.imported }]]
    : [['확인 상태', FRESH], ['근거 종류', PROVENANCE], ['출처', { local: MARKS.local, imported: MARKS.imported }], ['표시', { conflict: MARKS.conflict }]];
  const intro = kind === 'source'
    ? '소스는 지식의 근거가 되는 원본(코드 저장소, 문서, DB, Slack 채널 등)의 기록입니다. 상태는 그 원본을 얼마나 읽었는지를 뜻합니다.'
    : '토픽은 업무 개념별 노트이고, claim 은 토픽 안의 개별 사실입니다. claim 마다 확인 상태와 근거 종류가 붙고, 토픽 카드의 숫자는 그 토픽에 속한 claim 수입니다.';
  return (
    <details className="legend panel"><summary>상태 안내</summary><p className="hint">{intro}</p>
      {parts.map(([title, table]) => <Fragment key={title}><h3>{title}</h3><ListTable><tbody><LegendRows table={table} /></tbody></ListTable></Fragment>)}
    </details>
  );
}

// The running hourglass turns over while a run works; React keeps its element, so the turn is not restarted.
export const RunningIcon = () => <span className="spin" aria-hidden="true">{STATUS_ICON.running}</span>;
export const RunningText = () => <><RunningIcon />{` ${STATUS_LABEL.running}`}</>;
// A sidebar value still being read: the same turning hourglass, so a slow check does not look stuck.
export const CheckingText = () => <><RunningIcon /> 확인 중…</>;
// A page or section still loading: the same turning hourglass, so a slow load does not look stuck.
export const Loading = ({ text = '불러오는 중입니다…' }: { text?: string }) => <p className="sub"><RunningIcon /> {text}</p>;
// A longer explanation: a summary line, then its points as a short list, so it does not run on as one paragraph.
export const HintList = ({ summary, points }: { summary: string; points: string[] }) => (
  <div className="hint hint-list" data-hint-list=""><p>{summary}</p><ul>{points.map(point => <li key={point}>{point}</li>)}</ul></div>
);

// A run an automation started (server `source`, e.g. a Slack relay) rather than a person in this GUI.
export const SourceChip = ({ run }: { run: Pick<Run, 'source'> }) =>
  run.source ? <>{' '}<span className="chip accent" title={run.source}>🤖 자동화</span></> : null;
export const WaitingChip = () => <>{' '}<span className="chip warn">{statusText('waiting')}</span></>;
export const AskingChip = () => <>{' '}<span className="chip warn">{statusText('asking')}</span></>;
export const UnpublishedChip = () => <span className="chip warn" title="준비 결과를 확인하고 게시해야 팀 저장소에 올라갑니다.">{statusText('unpublished')}</span>;

// A run's state as the run list shows it; `step` marks a finished run that a later step of the same job continued.
export function RunState({ status, pending, step, asking }: { status?: string; pending?: number; step?: boolean; asking?: number }) {
  if (!status) return null;
  if (status === 'running') return <><RunningText />{pending ? <WaitingChip /> : null}{asking ? <AskingChip /> : null}</>;
  return <>{statusText(step && status === 'done' ? 'step' : status)}</>;
}
// The state of a whole job from its last run: a finished publish preparation still waits for the confirmation.
// A fix proposal for held items is a side step: the preparation before it still waits for the confirmation.
export const waitsForConfirm = (last: { status?: string; phase?: string }) =>
  (last.phase === 'prepare' && last.status === 'done') || (last.phase === 'fix' && !!last.status && last.status !== 'running');
export function JobState({ last }: { last: { status?: string; pending?: number; asking?: number; phase?: string } }) {
  if (waitsForConfirm(last)) return <><UnpublishedChip /> 준비 완료</>;
  return <RunState status={last.status} pending={last.pending} asking={last.asking} />;
}

// A connector (MCP) the run reached for while the Claude CLI could not use it: how to connect it, then continue.
export function ConnectorNotice({ event }: { event: { name?: string; status?: string } }) {
  const name = String(event.name || '').replace(/^claude\.ai\s+/, '');
  const why = event.status === 'needs-auth' || /auth/.test(event.status || '') ? '로그인이 필요합니다' : '연결되어 있지 않습니다';
  return (
    <div className="notice warn">이 작업에 <strong>{name}</strong>{` 연결이 필요한데 ${why}. Claude Code 에서 `}<code>/mcp</code>{` 로 ${name} 을 연결한 뒤, 아래 "이어서 지시하기"로 다시 요청해 주세요.${name === 'Slack' ? ' 왼쪽 아래 상태 영역의 Slack 줄에서도 연결할 수 있습니다.' : ''}`}</div>
  );
}

export function CommitLink({ repository, sha }: { repository: string; sha?: string }) {
  if (!sha) return null;
  const short = sha.slice(0, 7);
  return /^github\.com\/[\w.-]+\/[\w.-]+$/.test(repository)
    ? <a href={`https://${repository}/commit/${sha}`} target="_blank" rel="noopener noreferrer"><code>{short}</code></a>
    : <code>{short}</code>;
}

// Icons of the icon buttons (stroked with the text color). The button around one carries the words in title and
// aria-label; the icon itself is hidden from screen readers.
export const RefreshIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
    <path d="M21 3v6h-6" />
  </svg>
);
// The logo's star (✦) drawn as a shape, not a character: a font draws ✦ at its own size and baseline (6.5px and 1px
// low in WebKit, larger in Chromium), while this one is the same size in every browser and exactly in the tile's middle.
export const BrandMark = () => (
  <span className="brand-mark" aria-hidden="true">
    <svg viewBox="0 0 24 24"><path d="M12 0C12.9 7.6 16.4 11.1 24 12C16.4 12.9 12.9 16.4 12 24C11.1 16.4 7.6 12.9 0 12C7.6 11.1 11.1 7.6 12 0Z" /></svg>
  </span>
);
export const PencilIcon =() => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" /></svg>;
export const PrevIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>;
export const NextIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>;

// A copy button drawn as an icon, named "복사". After a click the icon turns into a check (named "복사됨") or a
// cross ("복사 실패") for a moment, then back; no words are shown beside it, so the button keeps its size and place.
// `copy` throws when the copy did not happen.
export const COPY_SHOWN_MS = 1500;
const COPY_LABEL = { idle: '복사', done: '복사됨', failed: '복사 실패' } as const;
const COPY_ICON: Record<string, ReactNode> = {
  idle: <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 3.5v-.5a1.5 1.5 0 0 0-1.5-1.5H4a1.5 1.5 0 0 0-1.5 1.5v5A1.5 1.5 0 0 0 4 9.5h.5" /></svg>,
  done: <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 8.5l3.2 3L13 4.5" /></svg>,
  failed: <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 4l8 8M12 4l-8 8" /></svg>,
};
export function CopyButton({ copy }: { copy: () => Promise<unknown> }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const click = async () => {
    let ok = true;
    try { await copy(); } catch (_) { ok = false; }
    setState(ok ? 'done' : 'failed');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), COPY_SHOWN_MS);
  };
  const label = COPY_LABEL[state];
  return <button type="button" className={`icon-btn copy-btn${state === 'idle' ? '' : ` ${state}`}`} aria-label={label} title={label} data-copy="" data-state={state} onClick={click}>{COPY_ICON[state]}</button>;
}

// Rows per page of a long list (작업 기록, 매거진).
export const LIST_PAGE_SIZE = 20;

// A long list's page switch: ‹, the page numbers, ›. `page` counts from 0.
export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="row pager" role="navigation" aria-label="페이지">
      <button type="button" className="icon-btn sm" data-page={page - 1} title="이전" aria-label="이전" disabled={page === 0} onClick={() => onPage(page - 1)}><PrevIcon /></button>
      {Array.from({ length: pages }, (_, n) => (
        <button key={n} type="button" className={`mini${n === page ? ' primary' : ''}`} data-page={n} aria-current={n === page ? 'page' : undefined} onClick={() => onPage(n)}>{n + 1}</button>
      ))}
      <button type="button" className="icon-btn sm" data-page={page + 1} title="다음" aria-label="다음" disabled={page === pages - 1} onClick={() => onPage(page + 1)}><NextIcon /></button>
    </div>
  );
}

export const SEARCH_DELAY_MS = 300;
export const SearchIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>;
export const CloseIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>;

// The search field above a list (작업 기록, 매거진): `onSearch` gets the words 300ms after the typing stops, or at
// once on Enter; an emptied field (the field's ×, or the last letter deleted) is sent at once, so the whole list
// comes back without waiting. The field keeps what is typed while the list changes under it. It sits in a bar that
// stays at the top of the screen while the list scrolls, with `children` (the result count) under the field.
export function SearchBox({ value, onSearch, label, placeholder, children }: { value: string; onSearch: (q: string) => void; label: string; placeholder: string; children?: ReactNode }) {
  const [text, setText] = useState(value);
  const last = useRef(value);
  const send = useRef(onSearch);
  send.current = onSearch;
  useEffect(() => {
    const q = text.trim();
    if (q === last.current) return;
    if (!q) { last.current = ''; send.current(''); return; }
    // Words already sent (by Enter while the timer ran) are not sent again.
    const timer = window.setTimeout(() => { if (text.trim() === last.current) return; last.current = text.trim(); send.current(text.trim()); }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [text]);
  return (
    <div className="search-bar">
      <form className="list-search" role="search" onSubmit={ev => { ev.preventDefault(); last.current = text.trim(); send.current(text.trim()); }}>
        <SearchIcon />
        <input type="search" value={text} onChange={ev => setText(ev.target.value)} aria-label={label} placeholder={placeholder} autoComplete="off" enterKeyHint="search" />
      </form>
      {children}
    </div>
  );
}

// Under a list's search field while searching: how many matched (all of them, not one page), '검색 중' while the
// answer is on its way, '검색 결과 없음' for none. `extra` follows the count (the magazine's unread issues).
export function SearchCount({ q, busy, total, extra }: { q: string; busy: boolean; total: number; extra?: string }) {
  if (!q) return null;
  const text = busy ? '검색 중' : total ? `검색 결과 ${total}건${extra ? ` · ${extra}` : ''}` : `검색 결과 없음${extra ? ` · ${extra}` : ''}`;
  return <p className="search-count hint" data-search-count="" aria-live="polite">{text}</p>;
}

// The words of a list's search in its address (#/runs?q=…), so going back to the list finds it as it was; replaced
// in place, so typing adds no history entries.
export function keepQuery(q: string) {
  const [path] = location.hash.split('?');
  const next = q ? `${path}?q=${encodeURIComponent(q)}` : path;
  if (location.hash !== next) history.replaceState(history.state, '', next || '#/');
}
