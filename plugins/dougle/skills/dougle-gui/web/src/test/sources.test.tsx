/// <reference types="vite/client" />
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import css from '../app.css?raw';
import { ListTable } from '../components/ui';
import { PageSources } from '../pages/Knowledge';
import { PageRuns } from '../pages/Runs';
import { stubFetch } from './fetchStub';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('소스 관찰 칸', () => {
  it("links a GitHub source's commits and leaves deploy tags and other sources' words alone", async () => {
    stubFetch({ '/api/sources': [
      { key: 'S001', title: 'S001 — rms-server', state: 'partial', location: 'https://github.com/org/rms-server',
        observed: '2026-11-04 (reload 2026-11-06: fe3c2ae, 이미지 태그 20261105-02)' },
      { key: 'S002', title: 'S002 — 정책', state: 'read', location: 'https://wiki.example/x', observed: '2026-11-07 (reload. 이전 2026-11-06 abc1234)' },
      { key: 'S003', title: 'S003 — Kafka UI', state: 'partial', observed: '2026-11-09' },
    ] });
    render(<PageSources />);
    const link = (await screen.findByText('fe3c2ae')).closest('a');
    expect(link?.getAttribute('href')).toBe('https://github.com/org/rms-server/commit/fe3c2ae');
    expect(document.querySelectorAll('td.observed ul.obs a')).toHaveLength(1);
    expect(screen.getByText(/20261105-02/)).toBeTruthy();
    // A note of one line is a timeline of one dot as well.
    expect([...document.querySelectorAll('td.observed ul.obs')].map(ul => ul.children.length)).toEqual([2, 2, 1]);
  });
});

describe('목록 표의 모바일 카드', () => {
  it("names every cell after its column and marks the card's first line and select box", () => {
    const table = (rows: string[]) => (
      <ListTable><thead><tr><th className="num">#</th><th data-label="" data-card="check"><input type="checkbox" /></th><th>ID</th><th data-card="main">대상</th><th>상태</th></tr></thead>
        <tbody>{rows.map((r, i) => <tr key={r}><td className="num">{i + 1}</td><td><input type="checkbox" /></td><td>{r}</td><td>{`대상 ${r}`}</td><td>읽음</td></tr>)}</tbody></ListTable>
    );
    const { rerender } = render(table(['S001']));
    const cells = () => [...document.querySelectorAll('tbody tr:last-child td')] as HTMLElement[];
    expect(cells().map(c => c.dataset.label)).toEqual(['#', '', 'ID', '대상', '상태']);
    expect(cells().map(c => c.dataset.card ?? null)).toEqual([null, 'check', null, 'main', null]);
    // Rows added later are named as well.
    rerender(table(['S001', 'S002']));
    expect(cells()[3].dataset.card).toBe('main');
    expect(cells()[2].dataset.label).toBe('ID');
  });

  it('carries the time, type and state marks to the cells and marks a cell with nothing to say', () => {
    render(<ListTable><thead><tr><th data-card="time" data-label="">시각</th><th data-card="type">타입</th><th data-card="main">내용</th><th>비고</th><th>선택</th><th data-card="state">상태</th></tr></thead>
      <tbody><tr><td>12. 09. 15:05</td><td>질문</td><td>제목</td><td><span className="hint">-</span></td><td><input type="checkbox" /></td><td>✅ 완료</td></tr>
        <tr><td>12. 09. 14:03</td><td>연결</td><td>제목 2</td><td>실행 못 한 도구 1</td><td></td><td>❌ 실패</td></tr></tbody></ListTable>);
    const rows = [...document.querySelectorAll('tbody tr')].map(tr => [...tr.children] as HTMLElement[]);
    expect(rows[0].map(c => c.dataset.card ?? null)).toEqual(['time', 'type', 'main', null, null, 'state']);
    expect(rows[0][0].dataset.label).toBe('');
    // A lone '-' and an empty cell are left out of the card; a cell holding only a control is not.
    expect(rows.map(r => r.map(c => 'empty' in c.dataset))).toEqual([[false, false, false, true, false, false], [false, false, false, false, true, false]]);
  });

  it('작업 기록 names the type column 타입, shows the time bare and marks the card order', async () => {
    stubFetch({ '/api/runs': [
      { id: '000000000001', kind: 'ask', phase: 'run', title: '입하 확정 조건', status: 'done', created: 1796800000 },
      { id: '000000000002', kind: 'connect', phase: 'run', title: '저장소 연결', status: 'failed', created: 1796790000, denials: [{ tool: 'Bash', detail: 'x' }] },
    ] });
    render(<PageRuns />);
    await screen.findByText('입하 확정 조건');
    expect([...document.querySelectorAll('.runs-table thead th')].map(th => th.textContent)).toEqual(['#', '시각', '타입', '내용', '비고', '상태']);
    expect(document.querySelector('.runs-filter')?.getAttribute('aria-label')).toBe('타입');
    // The type filter is a row of chips without a radio dot; the chosen one is the pressed (filled) chip.
    const chips = [...document.querySelectorAll('.runs-filter button.filter-chip')];
    expect(chips.map(c => [c.textContent, c.getAttribute('aria-pressed'), c.classList.contains('on')])).toEqual([['전체2', 'true', true], ['질문1', 'false', false], ['연결1', 'false', false]]);
    expect(document.querySelector('.runs-filter input')).toBeNull();
    expect(document.body.textContent).not.toContain('종류');
    const cells = [...document.querySelectorAll('.runs-table tbody tr:first-child td')] as HTMLElement[];
    expect(cells.map(c => [c.dataset.card ?? null, c.dataset.label])).toEqual([[null, '#'], ['time', ''], ['type', '타입'], ['main', '내용'], [null, '비고'], ['state', '상태']]);
    // The first job denied nothing: its 비고 is '-', which the card leaves out.
    expect('empty' in cells[4].dataset).toBe(true);
    expect(cells[5].textContent).toBe('✅ 완료');
  });

  it('draws cards at 640px and narrower: first line, then time, type, state, with a bare time and a 20px box', () => {
    const phone = css.slice(css.indexOf('@media (max-width: 640px)'));
    expect(css).toContain('@media (max-width: 640px)');
    expect(css).not.toContain('max-width: 600px');
    const rule = (selector: string) => (phone.split('\n').find(line => line.trim().startsWith(`.table-scroll > table.list:has(> thead) > tbody > ${selector} {`)) || '');
    expect(rule('tr > td[data-card="main"]')).toMatch(/order: -4;.*font-size: 15px; font-weight: 600;.*overflow-wrap: anywhere/);
    expect(rule('tr > td[data-card="main"]')).not.toMatch(/line-clamp|overflow: hidden|ellipsis/);
    expect(rule('tr > td[data-card="time"]')).toContain('order: -3');
    expect(rule('tr > td[data-card="type"]')).toContain('order: -2');
    expect(rule('tr > td[data-card="state"]')).toContain('order: -1');
    expect(rule('tr')).toMatch(/gap: 4px 12px; padding: 12px 0; border-bottom: 1px solid var\(--line\)/);
    expect(rule('tr > td::before')).toMatch(/content: attr\(data-label\); margin-right: 6px; color: var\(--muted\); font-size: 12px/);
    expect(phone).toContain('tr > td[data-label=""]::before');
    expect(phone).toMatch(/td\.num,\n.*td\[data-empty\] \{ display: none; \}/);
    expect(phone).toContain('input[type=checkbox] { width: 20px; height: 20px; margin: 0; }');
  });

  it('leaves a table without a header row alone', () => {
    render(<ListTable className="pkg-info"><tbody><tr><th>저장소</th><td>org/repo</td></tr></tbody></ListTable>);
    expect((document.querySelector('td') as HTMLElement).dataset.label).toBeUndefined();
  });

  it('keeps the chosen filter chip filled in every state, and shows no rectangle on a tap or on the main column', () => {
    const rule = (selector: string) => css.split('\n').find(line => line.startsWith(`${selector} {`)) ?? '';
    // Hover (which stays on a chip after a tap), press and focus all keep the chosen chip's fill.
    const chosen = rule('.filter-chip.on, .filter-chip.on:hover, .filter-chip.on:active, .filter-chip.on:focus, .filter-chip.on:focus-visible');
    expect(chosen).toContain('background: var(--accent); border-color: var(--accent); color: var(--accent-text);');
    expect(rule('.filter-chip.on small')).toContain('background: var(--accent-text); color: var(--accent);');
    // The browser's tap highlight is a rectangle; the focus ring follows the round chip and shows for the keyboard only.
    expect(rule('.filter-chip')).toContain('-webkit-tap-highlight-color: transparent;');
    expect(rule('.filter-chip')).toContain('border-radius: 999px;');
    expect(rule('.filter-chip:focus')).toContain('outline: none;');
    expect(rule('.filter-chip:focus-visible')).toContain('box-shadow: 0 0 0 2px var(--panel), 0 0 0 4px var(--accent);');
    expect(css).not.toMatch(/\.filter-chip:focus \{[^}]*box-shadow/);
    // The chip's ring comes after the chip's own `box-shadow: none`, or it would never show.
    expect(css.indexOf('.filter-chip:focus-visible {')).toBeGreaterThan(css.indexOf('.filter-chip {'));
    // Choosing a chip redraws the page and moves focus to the main column, which draws no ring around the page.
    expect(rule('main:focus-visible')).toContain('box-shadow: none;');
    expect(css.indexOf('main:focus-visible {')).toBeGreaterThan(css.indexOf(':focus-visible { outline: none; box-shadow: var(--ring); }'));
  });
});

it('finds a material by any published repository and links to its exact removal target', async () => {
  stubFetch({ '/api/sources': [
    { key: 'old~S001', title: '입고 정책', observed: '', state: 'read', published: ['team/a', 'team/b'] },
    { key: 'S001', title: '재고 기준', observed: '', state: 'read', published: [] },
  ] });
  render(<PageSources />);
  const query = await screen.findByLabelText('자료 검색');
  fireEvent.change(query, { target: { value: 'team/b' } });
  expect(screen.queryByText('재고 기준')).toBeNull();
  expect(screen.getByText('team/a').getAttribute('href')).toBe('https://github.com/team/a');
  expect(screen.getByText('입고 정책').getAttribute('href')).toBe('#/source/old~S001');
  expect(screen.getByText('삭제').getAttribute('href')).toBe('#/remove/old~S001');
});
