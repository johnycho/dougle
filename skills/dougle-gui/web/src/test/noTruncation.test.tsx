/// <reference types="vite/client" />
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import css from '../app.css?raw';
import { RunBox } from '../components/RunBox';
import { PageRuns, RUNS_COLUMNS, runsView } from '../pages/Runs';
import { stubFetch } from './fetchStub';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); runsView.kind = 'all'; runsView.page = 0; });

const LONG = '입하 확정 조건을 https://wiki.example/spaces/RMS/pages/123456789/' + 'a'.repeat(120)
  + ' 문서와 비교해서 정리해 줘 ' + 'RMS_RECEIVING_CONFIRM_STATUS_'.repeat(6) + ' 끝 문장까지';
const RUNS = [
  { id: '000000000001', kind: 'ask', phase: 'run', title: LONG, status: 'done', created: 1796800000 },
  { id: '000000000002', kind: 'connect', phase: 'run', title: '저장소 연결', status: 'failed', created: 1796790000, denials: [{ tool: 'Bash', detail: 'x' }] },
  { id: '000000000003', kind: 'magazine', phase: 'run', title: '매거진 2026-12-11', status: 'running', created: 1796780000, source: 'daily-magazine' },
];

// The title cell, found by its whole text (words are wrapped in spans to keep short tokens together).
const titleCell = (text = LONG) => screen.findByText((_, el) => el?.tagName === 'A' && el.textContent === text);

// The CSS rules (without comments) whose selector matches; each rule is one line in app.css.
const rules = (pattern: RegExp) => css.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter(line => pattern.test(line));

describe('잘림 없음', () => {
  it('작업 기록 shows every title whole, long links and identifiers included, and cuts no cell', async () => {
    stubFetch({ '/api/runs': RUNS });
    render(<PageRuns />);
    const link = await titleCell();
    expect(link.closest('td')?.textContent).toBe(LONG);
    const cells = [...document.querySelectorAll('.runs-table td')] as HTMLElement[];
    expect(cells.filter(c => c.classList.contains('nowrap'))).toEqual([]);
    // Only a short token (a date, a short code) is kept on one line; a long link or identifier may break anywhere.
    expect([...document.querySelectorAll('.runs-table td .nowrap')].filter(s => (s.textContent || '').length > 20)).toEqual([]);
    expect([...link.querySelectorAll('.long')].map(s => s.textContent)).toEqual(LONG.split(' ').filter(w => w.length > 30));
    expect(cells.some(c => c.style.textOverflow || c.style.whiteSpace === 'nowrap' || c.style.overflow)).toBe(false);
  });

  it('작업 기록 keeps the same columns under every type filter', async () => {
    stubFetch({ '/api/runs': RUNS });
    render(<PageRuns />);
    await titleCell();
    const columns = () => [...document.querySelectorAll('.runs-table colgroup col')].map(c => c.className);
    const all = columns();
    expect(all).toEqual(RUNS_COLUMNS.map(c => `c-${c}`));
    for (const kind of ['ask', 'connect', 'magazine', 'all']) {
      fireEvent.click(document.querySelector(`.runs-filter [data-kind="${kind}"]`) as HTMLElement);
      await titleCell(kind === 'connect' ? '저장소 연결' : kind === 'magazine' ? '매거진 2026-12-11' : LONG);
      expect(columns()).toEqual(all);
      expect([...document.querySelectorAll('.runs-table thead th')].length).toBe(all.length);
    }
  });

  it('sets the 작업 기록 column widths in CSS, independent of what the cells hold', () => {
    expect(rules(/^table\.list\.runs-table \{/)).toEqual(['table.list.runs-table { table-layout: fixed; }']);
    for (const c of RUNS_COLUMNS.filter(c => c !== 'main')) {
      expect(rules(new RegExp(`\\.runs-table col\\.c-${c}\\b[^{]*\\{ width: [\\d.]+em; \\}`)).length).toBeGreaterThan(0);
    }
    expect(rules(/col\.c-main/)).toEqual([]);
    // On a narrow screen the table stays a full-width table instead of scrolling sideways (cards take over at 640px).
    expect(rules(/^ {2}table\.list\.runs-table \{/)).toEqual(['  table.list.runs-table { display: table; overflow: visible; }']);
    expect(rules(/runs-table th, table\.list\.runs-table td \{ overflow-wrap: anywhere; \}/).length).toBe(2);
  });

  it('clips nothing with an ellipsis or a line clamp, except the side menu summary rows and a text field', () => {
    expect(css).not.toMatch(/line-clamp/);
    expect(rules(/text-overflow: ellipsis/).map(line => line.trim().split(' {')[0])).toEqual([
      '.side-foot .switch-row b, .side-foot .switch-row small',
      '.side-foot .srow .v',
      'input[type=text]',
    ]);
    // The step log wraps instead of running past its box.
    expect(rules(/^\.steps div \{/)).toEqual(['.steps div { padding: 0; white-space: pre-wrap; overflow-wrap: anywhere; }']);
    expect(rules(/^\.card p \{/)[0]).not.toMatch(/overflow: hidden|-webkit-box/);
  });

  it('질문자용 터미널에는 안전한 작업 요약과 처리 결과를 남긴다', async () => {
    let send: (event: object) => void;
    class Source {
      onmessage?: (ev: { data: string }) => void;
      constructor() { send = event => this.onmessage?.({ data: JSON.stringify({ ...event, structured_reply: true }) }); }
      addEventListener() {}
      close() {}
    }
    vi.stubGlobal('EventSource', Source);
    stubFetch({ '/api/runs/abcdef123456': { ...RUNS[0], id: 'abcdef123456' } });
    await act(async () => { render(<RunBox runId="abcdef123456" />); });
    await act(async () => {
      send({ kind: 'approval', id: 'a', tool: 'Bash', detail: 'private-command', summary: 'Bash · git log' });
      send({ kind: 'approval_auto', tool: 'Read', detail: '로컬 지식', reason: 'auto' });
      send({ kind: 'tool', name: 'Read #1', detail: '파일 읽기 성공' });
      send({ kind: 'approval_done', id: 'a', decision: 'deny' });
      send({ kind: 'question', id: 'b', question: 'private-question' });
      send({ kind: 'question_done', id: 'b', answer: 'private-answer' });
      send({ kind: 'result', text: '[확인 필요]\n안녕하세요, 확인한 내용 안내드립니다.' });
      send({ kind: 'exit', status: 'done' });
      send({ kind: 'stderr', text: '자동화 · 내 DM을 보내지 않았습니다.' });
    });
    const steps = document.querySelector('.steps')!;
    expect(document.querySelector('.answer')?.textContent).not.toContain('[확인 필요]');
    expect(document.querySelector('.answer')?.textContent).toContain('안녕하세요');
    expect(document.body.textContent).toContain('본인 검토용 문안입니다.');
    expect(steps.innerHTML).not.toContain('private-');
    expect(steps.textContent).toContain('Bash · git log → 거부');
    expect(steps.textContent).toContain('Read 로컬 지식');
    expect(steps.textContent).toContain('$Read 파일 읽기');
    expect(steps.textContent).not.toContain('파일 읽기 성공');
    expect(steps.textContent).toContain('답변 작성');
    expect(steps.textContent).toContain('내 DM을 보내지 않았습니다.');
  });

  // A finished run's "실행하지 못한 도구" list once held a URL and a regular expression with no space in it, and the
  // page grew 5,286px wide on a 390px phone: each such line now wraps inside its card.
  it('wraps a long command with no space in it inside its card: a tool that could not run, an approval, a notice', async () => {
    const COMMAND = "grep -rnE '(PurchaseOrderReceiveService|" + 'ReceivingConfirmCapacityReservation|'.repeat(20) + ")' https://wiki.example/" + 'x'.repeat(300);
    class Source {
      static last: Source | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      constructor() { Source.last = this; }
      addEventListener() {}
      close() {}
    }
    vi.stubGlobal('EventSource', Source);
    stubFetch({ '/api/runs/abcdef123456': { id: 'abcdef123456', kind: 'magazine', phase: 'run', title: '매거진 2026-12-12', status: 'done', created: 1796800000 } });
    await act(async () => { render(<RunBox runId="abcdef123456" />); });
    await act(async () => {
      const send = (event: object) => Source.last!.onmessage?.({ data: JSON.stringify(event) });
      send({ kind: 'approval', id: 'a1', tool: 'Bash', detail: COMMAND, at: 1796800001 });
      send({ kind: 'result', text: '끝', at: 1796800002, denials: [{ tool: 'Bash', detail: COMMAND }, { tool: 'WebFetch', detail: 'https://wiki.example/' + 'y'.repeat(400) }] });
    });
    const items = [...document.querySelectorAll('.run > .denials > .notice.warn > ul:not(.hint-list) > li')];
    expect(items.map(li => li.textContent)).toEqual([`Bash ${COMMAND}`, `WebFetch https://wiki.example/${'y'.repeat(400)}`]);
    expect(document.querySelector('.approval pre')?.textContent).toBe(COMMAND);
    // The whole command stays (no cut), and the CSS lets it break anywhere instead of overflowing.
    expect(rules(/^\.run, \.notice, \.approval, \.hint \{/)).toEqual(['.run, .notice, .approval, .hint { min-width: 0; overflow-wrap: anywhere; }']);
    expect(rules(/\.run \.denials li \{/)).toEqual(['.notice li, .notice code, .approval code, .hint code, .run .denials li { min-width: 0; overflow-wrap: anywhere; word-break: break-word; }']);
    expect(rules(/^\.approval pre \{/)[0]).toMatch(/white-space: pre-wrap; word-break: break-all;/);
    // No rule turns wrapping off for these cards.
    expect(rules(/(\.denials|\.notice|\.approval)[^{]*\{[^}]*(white-space: (nowrap|pre);|overflow-wrap: normal)/)).toEqual([]);
  });
});
