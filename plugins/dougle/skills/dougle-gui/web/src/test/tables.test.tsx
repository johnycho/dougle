/// <reference types="vite/client" />
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import css from '../app.css?raw';
import { Markdown } from '../components/ui';
import { PHONE_CSS, fitIssueToPhone } from '../lib/magazine';
import { tokenParts } from '../lib/markdown';
import tablesSource from '../lib/tables.ts?raw';
import { NARROW_ATTR, fitTables, markColumns } from '../lib/tables';
import { IssueFrame } from '../pages/Magazine';

afterEach(() => { cleanup(); });

// The CSS rules (without comments) whose selector matches; each rule is one line in app.css.
const rules = (pattern: RegExp) => css.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter(line => pattern.test(line));
const table = (html: string) => {
  const box = document.createElement('div');
  box.innerHTML = html;
  document.body.appendChild(box);
  return box.querySelector('table') as HTMLTableElement;
};
// jsdom lays nothing out: a table's widths are set by hand.
const widths = (t: HTMLTableElement, scroll: number, client: number) => {
  Object.defineProperty(t, 'scrollWidth', { configurable: true, value: scroll });
  Object.defineProperty(t, 'clientWidth', { configurable: true, value: client });
};
const HINT = /표를 옆으로|dougle-table-hint/;

// On a 390px phone the magazine's tables (and the GUI's Markdown tables) squeezed the label column to 40–60px, so
// "🏭 입고지" or "📦 일별 CAPA" wrapped word by word. Columns now keep a minimum width and a table too wide for the
// screen scrolls sideways inside its own box; its cut-off right edge shows there is more, with no line of text.
describe('휴대폰 표', () => {
  it('keeps a column of short values narrow and on one line, and leaves label and text columns to the minimum width', () => {
    const t = table('<table><thead><tr><th>#</th><th>용어</th><th>뜻</th><th>SKU</th></tr></thead><tbody>'
      + '<tr><td>①</td><td>🏭 입고지</td><td>센터 안에서 입고를 받는 곳입니다.</td><td>100</td></tr>'
      + '<tr><td>12</td><td>📦 일별 CAPA</td><td>운영시간의 날짜별 입고 가능 SKU와 UNIT입니다.</td><td>5,000</td></tr></tbody></table>');
    markColumns(t);
    const narrow = [...t.rows].map(r => [...r.cells].map(c => c.hasAttribute(NARROW_ATTR)));
    expect(narrow).toEqual([[true, false, false, true], [true, false, false, true], [true, false, false, true]]);
    // A colspan cell neither counts nor is marked.
    const wide = table('<table><tr><td colspan="2">합계 행입니다</td></tr><tr><td>1</td><td>2</td></tr></table>');
    markColumns(wide);
    expect(wide.rows[0].cells[0].hasAttribute(NARROW_ATTR)).toBe(false);
    expect(wide.rows[1].cells[0].hasAttribute(NARROW_ATTR)).toBe(true);
  });

  // A line above every wide table ("↔ 표를 옆으로 밀어…") was more noise than help: it is gone.
  it('puts no line of text next to a table wider than its box', () => {
    const t = table('<table><tr><td>a</td></tr></table>');
    widths(t, 520, 324);
    fitTables(t.parentElement as HTMLElement);
    expect(t.parentElement?.children.length).toBe(1);
    expect(tablesSource).not.toMatch(HINT);
  });

  it('marks the tables of an answer or a topic drawn from Markdown, with no line about scrolling', () => {
    render(<Markdown text={'| # | 용어 | 뜻 |\n|---|---|---|\n| 1 | 📦 일별 CAPA | 운영시간의 날짜별 입고 가능 SKU와 UNIT입니다. |'} />);
    const t = document.querySelector('.md table') as HTMLTableElement;
    expect([...t.rows].map(r => r.cells[0].hasAttribute(NARROW_ATTR))).toEqual([true, true]);
    expect(t.rows[1].cells[1].hasAttribute(NARROW_ATTR)).toBe(false);
    widths(t, 600, 310);
    fireEvent(window, new Event('resize'));
    expect(t.previousElementSibling).toBeNull();
    expect(document.querySelector('.md')?.textContent).not.toMatch(HINT);
  });

  it('gives the GUI Markdown tables on a phone a minimum column width and a sideways scroll in their own box', () => {
    expect(rules(/^ {2}\.md table \{/)).toEqual(['  .md table { display: block; width: auto; max-width: 100%; overflow-x: auto; font-size: 12px; }']);
    expect(rules(/^ {2}\.md th, \.md td \{/)).toEqual(['  .md th, .md td { padding: 4px 6px; min-width: 7em; word-break: keep-all; overflow-wrap: break-word; }']);
    expect(rules(/^ {2}\.md tr > :first-child \{/)).toEqual(['  .md tr > :first-child { min-width: 6em; }']);
    expect(rules(/^ {2}\.md th\[data-dougle-narrow\]/)).toEqual(['  .md th[data-dougle-narrow], .md td[data-dougle-narrow] { min-width: 0; white-space: nowrap; }']);
    // A short joined word stays whole on a phone too (it used to be let go there), and no rule lets any word break anywhere.
    expect(rules(/\.md t[dh] \.nowrap/)).toEqual([]);
    expect(rules(/^ {2}\.md th, \.md td \{[^}]*anywhere/)).toEqual([]);
    expect(css).not.toMatch(HINT);
  });

  it('keeps a short word joined by a bracket or a middle dot whole, as one joined by - / . :', () => {
    const kept = (text: string) => tokenParts(text).filter(p => p.cls === 'nowrap').map(p => p.text);
    expect(kept('철회(withdrawn) 상태')).toEqual(['철회(withdrawn)']);
    expect(kept('검수·검품·입하·적치 담당')).toEqual(['검수·검품·입하·적치']);
    expect(kept('inbound-api 서버')).toEqual(['inbound-api']);
    expect(kept('일반 문장입니다')).toEqual([]);
  });

  it('puts the same table rules into every magazine issue on a phone, and marks its tables when it loads', () => {
    const phone = PHONE_CSS.slice(PHONE_CSS.indexOf('@media (max-width:640px){'));
    expect(phone).toMatch(/:root th,:root td\{padding:4px 7px;min-width:7em;word-break:keep-all;overflow-wrap:break-word\}/);
    expect(phone).toMatch(/:root tr>:first-child\{min-width:6em\}/);
    expect(phone).toMatch(new RegExp(`:root th\\[${NARROW_ATTR}\\],:root td\\[${NARROW_ATTR}\\]\\{min-width:0;white-space:nowrap\\}`));
    expect(phone).toMatch(/:root td \.nowrap,:root th \.nowrap\{white-space:nowrap\}/);
    expect(PHONE_CSS).not.toMatch(HINT);
    render(<IssueFrame src="./api/magazine/6201" title="t" />);
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    const doc = frame.contentDocument as Document;
    if (!doc.documentElement) doc.appendChild(doc.createElement('html'));
    if (!doc.body) doc.documentElement.appendChild(doc.createElement('body'));
    doc.body.innerHTML = '<article><table><thead><tr><th>#</th><th>누가 → 누구</th></tr></thead><tbody>'
      + '<tr><td>①</td><td>PAPO → inbound-outdoor-api</td></tr></tbody></table></article>';
    fireEvent.load(frame);
    const cells = [...doc.querySelectorAll('td')];
    expect(cells.map(c => c.hasAttribute(NARROW_ATTR))).toEqual([true, false]);
    expect([...cells[1].querySelectorAll('.nowrap')].map(s => s.textContent)).toEqual(['inbound-outdoor-api']);
    // Loading again changes nothing more.
    fitIssueToPhone(doc);
    expect(cells[1].querySelectorAll('.nowrap').length).toBe(1);
  });
});

// A cell spanning several rows (rowspan) or standing beside a taller cell showed its text in the middle of its height,
// so a long span looked empty at its top (the browser's default for a table cell). Every table now starts its cells
// at the top: the GUI's own tables, its Markdown tables, and the magazine issues, whose own style may say nothing.
describe('표 칸 세로 정렬', () => {
  const declared = (line: string) => line.match(/vertical-align:\s*([^;}]+)/)?.[1].trim();
  const cellSelector = (line: string) => line.slice(0, line.indexOf('{')).split(',').some(s => /(^|[\s>+~])(td|th)([.:[\s]|$)/.test(s.trim()));

  it('starts every cell of the GUI at its top, and no rule puts a cell back in the middle', () => {
    expect(rules(/^th, td \{/)).toEqual(['th, td { vertical-align: top; }']);
    expect(rules(/^table\.list th, table\.list td \{/)[0]).toContain('vertical-align: top;');
    expect(rules(/^\.md th, \.md td \{/)[0]).toContain('vertical-align: top;');
    // Any rule naming a cell that sets a vertical alignment sets it to the top (the Slack destinations once said middle).
    const set = rules(/vertical-align/).filter(cellSelector);
    expect(set.length).toBeGreaterThanOrEqual(3);
    expect(set.filter(line => declared(line) !== 'top')).toEqual([]);
    expect(rules(/\.dest-list td \{/)).toEqual([]);
    // Horizontal alignment stays: text to the left, the row numbers to the right.
    expect(rules(/^table\.list \.num \{/)[0]).toContain('text-align: right;');
    expect(rules(/^\.md th, \.md td \{/)[0]).toContain('text-align: left;');
  });

  // A row beside text that can run over several lines starts at that text's first line, not its middle: the run
  // header's state beside a long question, a search hit's chips beside its title, a checkbox beside its label, the
  // publish plan's state and bars, and the Slack destinations on a phone.
  it('starts rows beside multi-line text at the first line, and keeps one-line toolbars centred', () => {
    const align = (re: RegExp) => rules(re)[0]?.match(/align-items:\s*([^;}]+)/)?.[1].trim();
    expect(align(/^\.run \.head \{/)).toBe('flex-start');
    expect(align(/^\.result > \.row \{/)).toBe('baseline');
    expect(align(/^\.pick \{/)).toBe('baseline');
    expect(align(/^\.plan-table \.state-box \{/)).toBe('baseline');
    expect(align(/^\.hold-bar \{/)).toBe('flex-start');
    expect(align(/^\.fix-foot \{/)).toBe('flex-start');
    expect(align(/^ {2}\.table-scroll > table\.dest-list > tbody > tr \{/)).toBe('baseline');
    // Toolbars and icon rows of one line stay centred on purpose.
    expect(align(/^\.actions \{/)).toBe('center');
    expect(align(/^\.find-bar \{/)).toBe('center');
  });

  it('leaves a phone\'s card rows alone: their cells are blocks, not table cells', () => {
    expect(rules(/^ {2}\.table-scroll > table\.list:has\(> thead\) > tbody > tr > td \{/)[0]).toContain('display: block;');
    expect(rules(/^ {2}\.table-scroll > table\.dest-list > tbody > tr > td \{/)[0]).toContain('display: block;');
  });

  it('starts the cells of a magazine issue at their top at every width, over the issue\'s own style', () => {
    const everyWidth = PHONE_CSS.split('@media')[0];
    expect(everyWidth).toContain(':root th,:root td{vertical-align:top}');
    expect(PHONE_CSS.slice(PHONE_CSS.indexOf('@media')).match(/vertical-align/g)).toBeNull();
    // An issue whose style says nothing (the browser's middle), or says middle, and a cell spanning three rows.
    render(<IssueFrame src="./api/magazine/6202" title="t" />);
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    const doc = frame.contentDocument as Document;
    if (!doc.documentElement) doc.appendChild(doc.createElement('html'));
    if (!doc.head) doc.documentElement.prepend(doc.createElement('head'));
    if (!doc.body) doc.documentElement.appendChild(doc.createElement('body'));
    const own = doc.createElement('style');
    own.textContent = 'td{vertical-align:middle;text-align:center}';
    doc.head.appendChild(own);
    doc.body.innerHTML = '<article><table><tbody><tr><td rowspan="3">입하</td><td>차량 번호</td></tr>'
      + '<tr><td>하차 수량</td></tr><tr><td>보관 온도</td></tr></tbody></table><table><tr><th>단계</th><td valign="middle">적치</td></tr></table></article>';
    const win = doc.defaultView as Window;
    expect(win.getComputedStyle(doc.querySelector('td') as Element).verticalAlign).toBe('middle');
    fireEvent.load(frame);
    const cells = [...doc.querySelectorAll('td, th')];
    expect(cells.map(c => win.getComputedStyle(c).verticalAlign)).toEqual(['top', 'top', 'top', 'top', 'top', 'top']);
    expect((cells[0] as HTMLTableCellElement).rowSpan).toBe(3);
    // The issue's horizontal alignment is its own.
    expect(win.getComputedStyle(cells[0]).textAlign).toBe('center');
  });
});
