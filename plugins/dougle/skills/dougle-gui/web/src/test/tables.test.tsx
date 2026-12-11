/// <reference types="vite/client" />
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import css from '../app.css?raw';
import { Markdown } from '../components/ui';
import { PHONE_CSS, fitIssueToPhone } from '../lib/magazine';
import { tokenParts } from '../lib/markdown';
import { HINT_CLASS, HINT_TEXT, NARROW_ATTR, WIDE_ATTR, fitTables, markColumns, markWide } from '../lib/tables';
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

// On a 390px phone the magazine's tables (and the GUI's Markdown tables) squeezed the label column to 40–60px, so
// "🏭 입고지" or "📦 일별 CAPA" wrapped word by word. Columns now keep a minimum width and a table too wide for the
// screen scrolls sideways inside its own box, under a line saying so.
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

  it('says above a table that it scrolls sideways while it is wider than its box, and takes the line away after', () => {
    const t = table('<table><tr><td>a</td></tr></table>');
    widths(t, 520, 324);
    markWide(t);
    expect(t.hasAttribute(WIDE_ATTR)).toBe(true);
    const hint = t.previousElementSibling as HTMLElement;
    expect([hint.className, hint.textContent, hint.getAttribute('aria-hidden')]).toEqual([HINT_CLASS, HINT_TEXT, 'true']);
    markWide(t);
    expect(t.parentElement?.querySelectorAll(`.${HINT_CLASS}`).length).toBe(1);
    widths(t, 324, 324);
    fitTables(t.parentElement as HTMLElement);
    expect(t.hasAttribute(WIDE_ATTR)).toBe(false);
    expect(t.parentElement?.querySelector(`.${HINT_CLASS}`)).toBeNull();
  });

  it('marks the tables of an answer or a topic drawn from Markdown, and again when the window is resized', () => {
    render(<Markdown text={'| # | 용어 | 뜻 |\n|---|---|---|\n| 1 | 📦 일별 CAPA | 운영시간의 날짜별 입고 가능 SKU와 UNIT입니다. |'} />);
    const t = document.querySelector('.md table') as HTMLTableElement;
    expect([...t.rows].map(r => r.cells[0].hasAttribute(NARROW_ATTR))).toEqual([true, true]);
    expect(t.rows[1].cells[1].hasAttribute(NARROW_ATTR)).toBe(false);
    expect(document.querySelector(`.${HINT_CLASS}`)).toBeNull();
    widths(t, 600, 310);
    fireEvent(window, new Event('resize'));
    expect(t.previousElementSibling?.className).toBe(HINT_CLASS);
  });

  it('gives the GUI Markdown tables on a phone a minimum column width and a sideways scroll in their own box', () => {
    expect(rules(/^ {2}\.md table \{/)).toEqual(['  .md table { display: block; width: auto; max-width: 100%; overflow-x: auto; font-size: 12px; }']);
    expect(rules(/^ {2}\.md th, \.md td \{/)).toEqual(['  .md th, .md td { padding: 4px 6px; min-width: 7em; word-break: keep-all; overflow-wrap: break-word; }']);
    expect(rules(/^ {2}\.md tr > :first-child \{/)).toEqual(['  .md tr > :first-child { min-width: 6em; }']);
    expect(rules(/^ {2}\.md th\[data-dougle-narrow\]/)).toEqual(['  .md th[data-dougle-narrow], .md td[data-dougle-narrow] { min-width: 0; white-space: nowrap; }']);
    // A short joined word stays whole on a phone too (it used to be let go there), and no rule lets any word break anywhere.
    expect(rules(/\.md t[dh] \.nowrap/)).toEqual([]);
    expect(rules(/^ {2}\.md th, \.md td \{[^}]*anywhere/)).toEqual([]);
    expect(rules(/^\.dougle-table-hint \{/).length).toBe(1);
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
    expect(PHONE_CSS).toContain(`:root .${HINT_CLASS}{`);
    render(<IssueFrame src="./api/magazine/2026-12-12" title="t" />);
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
