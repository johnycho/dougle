import { Fragment, useLayoutEffect, useRef, type ReactNode } from 'react';
import { errorCode, message, type Err } from '../lib/api';
import { FRESH, MARKS, PROVENANCE, STATE, STATUS_ICON, STATUS_LABEL, statusText, type Label } from '../lib/labels';
import { keepTokens, markdownBody, tokenParts } from '../lib/markdown';
import type { Run } from '../lib/types';

export function ErrorBox({ err }: { err: Err }) {
  return <div className="notice bad">{message(errorCode(err))}</div>;
}

// An answer's Markdown. The HTML is drawn by the safe renderer; cells of its tables keep short tokens whole.
export function Markdown({ text }: { text: string | null | undefined }) {
  const ref = useRef<HTMLDivElement>(null);
  const html = markdownBody(text);
  useLayoutEffect(() => { if (ref.current) keepTokens(ref.current); }, [html]);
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
export function ListTable({ className = '', children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => { if (ref.current) labelCells(ref.current); });
  return <div className="table-scroll"><table ref={ref} className={`list${className ? ' ' + className : ''}`}>{children}</table></div>;
}

// A header cell's `data-label` replaces its text as the name (empty for a select-all box or a time shown bare);
// `data-card` (main, check, time, type, state) goes to the cells of its column. A cell with nothing to say (no text
// or a lone '-', and no control) is marked `data-empty`, and a card leaves it out.
export function labelCells(table: HTMLTableElement) {
  const heads = Array.from(table.tHead?.rows[0]?.cells || []);
  if (!heads.length) return;
  Array.from(table.tBodies).forEach(body => Array.from(body.rows).forEach(row => Array.from(row.cells).forEach((cell, i) => {
    const head = heads[i];
    if (!head) return;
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
export function JobState({ last }: { last: { status?: string; pending?: number; asking?: number; phase?: string } }) {
  if (last.phase === 'prepare' && last.status === 'done') return <><UnpublishedChip /> 준비 완료</>;
  return <RunState status={last.status} pending={last.pending} asking={last.asking} />;
}

// A connector (MCP) the run reached for while the Claude CLI could not use it: how to connect it, then continue.
export function ConnectorNotice({ event }: { event: { name?: string; status?: string } }) {
  const name = String(event.name || '').replace(/^claude\.ai\s+/, '');
  const why = event.status === 'needs-auth' || /auth/.test(event.status || '') ? '로그인이 필요합니다' : '연결되어 있지 않습니다';
  return (
    <div className="notice warn">이 작업에 <strong>{name}</strong>{` 연결이 필요한데 ${why}. Claude Code 에서 `}<code>/mcp</code>{` 로 ${name} 을 연결한 뒤, 아래 "이어서 지시하기"로 다시 요청해 주세요.${name === 'Slack' ? ' 좌하단 상태의 Slack 줄에서도 연결할 수 있습니다.' : ''}`}</div>
  );
}

export function CommitLink({ repository, sha }: { repository: string; sha?: string }) {
  if (!sha) return null;
  const short = sha.slice(0, 7);
  return /^github\.com\/[\w.-]+\/[\w.-]+$/.test(repository)
    ? <a href={`https://${repository}/commit/${sha}`} target="_blank" rel="noopener noreferrer"><code>{short}</code></a>
    : <code>{short}</code>;
}
