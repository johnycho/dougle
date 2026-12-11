/// <reference types="vite/client" />
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import css from '../app.css?raw';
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
    expect(rules(/^\.steps div \{/)).toEqual(['.steps div { padding: 1px 0; white-space: pre-wrap; overflow-wrap: anywhere; }']);
    expect(rules(/^\.card p \{/)[0]).not.toMatch(/overflow: hidden|-webkit-box/);
  });
});
