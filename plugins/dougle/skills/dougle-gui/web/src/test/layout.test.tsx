import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import css from '../app.css?raw';
import { BrandMark } from '../components/ui';
import { FlowGuide } from '../pages/common';

afterEach(cleanup);
const app = import.meta.glob(['../App.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const block = (media: string) => {
  const start = css.indexOf(`@media (${media}) {`);
  return start < 0 ? '' : css.slice(start, css.indexOf('\n}\n', start));
};

describe('지식 흐름 (연결하기·공유하기·가져오기)', () => {
  it('names every step once, with the arrows only drawn (sideways wide, up or down on a phone)', () => {
    render(<FlowGuide active="publish" />);
    const edges = [...document.querySelectorAll('.flow .edge')] as HTMLElement[];
    const said = (el: HTMLElement) => [...el.childNodes].filter(n => !(n instanceof HTMLElement && n.getAttribute('aria-hidden') === 'true'))
      .map(n => n.textContent).join('').trim();
    expect(edges.map(said)).toEqual(['연결하기', '공유하기', '가져오기']);
    expect(edges.map(e => e.classList.contains('on'))).toEqual([false, true, false]);
    const arrows = edges.map(e => [e.querySelector('.arrow .wide')?.textContent, e.querySelector('.arrow .narrow')?.textContent]);
    expect(arrows).toEqual([['→', '↓'], ['→', '↓'], ['←', '↑']]);
    // 가져오기 comes back from the team: its arrow stands before the name.
    expect(edges[2].firstElementChild?.className).toBe('arrow');
    expect(edges[0].lastElementChild?.className).toBe('arrow');
  });

  it('stands upright where it no longer fits on one line, and stays a row on a wide screen', () => {
    const narrow = block('max-width: 700px');
    expect(narrow).toContain('.flow { flex-direction: column; align-items: stretch;');
    expect(narrow).toContain('.flow .arrow .wide { display: none; }');
    expect(narrow).toContain('.flow .arrow .narrow { display: inline; }');
    expect(css).toMatch(/^\.flow \{ display: flex; align-items: center; gap: 8px; flex-wrap: wrap;/m);
    expect(css).toMatch(/^\.flow \.arrow \.narrow \{ display: none; \}/m);
  });
});

describe('버튼 크기와 자리', () => {
  const rule = (selector: string) => css.split('\n').find(line => line.startsWith(`${selector} {`)) ?? '';
  const pages = import.meta.glob(['../pages/*.tsx', '../components/*.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

  it('has three sizes from shared tokens: a text button, a small one and an icon button, larger for fingers on a phone', () => {
    const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
    for (const token of ['--btn-font: 14px;', '--btn-line: 20px;', '--btn-py: 6px;', '--btn-px: 14px;', '--btn-sm-font: 13px;',
      '--btn-sm-line: 18px;', '--btn-sm-py: 4px;', '--btn-sm-px: 10px;', '--icon-btn: 34px;', '--icon-btn-sm: 28px;']) expect(root).toContain(token);
    expect(rule('button')).toContain('font-size: var(--btn-font); line-height: var(--btn-line);');
    expect(rule('button')).toContain('padding: var(--btn-py) var(--btn-px);');
    expect(rule('button.mini')).toBe('button.mini { font-size: var(--btn-sm-font); line-height: var(--btn-sm-line); padding: var(--btn-sm-py) var(--btn-sm-px); border-radius: 8px; }');
    // One square icon-button shape: rounded corners, a border that shows on hover.
    expect(rule('.icon-btn')).toContain('width: var(--icon-btn); height: var(--icon-btn); padding: 0; border-radius: var(--radius-sm); border: 1px solid transparent; background: none; color: var(--muted);');
    expect(rule('.icon-btn:hover')).toBe('.icon-btn:hover { background: var(--panel-2); color: var(--text); border-color: var(--line); }');
    expect(rule('.icon-btn.sm')).toContain('width: var(--icon-btn-sm); height: var(--icon-btn-sm);');
    expect(css.split('\n').filter(line => /(button|-btn)[^{]*\{[^}]*border-radius: 50%/.test(line))).toEqual([]);
    expect(block('max-width: 860px')).toContain(':root { --btn-py: 9px; --btn-sm-py: 8px; --icon-btn: 40px; --icon-btn-sm: 36px; }');
    // No page gives a button a size of its own any more, and nothing stretches a button across a phone.
    expect(css).not.toMatch(/\.side-foot button\.mini \{[^}]*(font-size|padding)/);
    expect(css).not.toMatch(/button \{ width: 100%/);
    expect(block('max-width: 520px')).toContain('.search button { align-self: flex-start; }');
  });

  it("puts a form's buttons on the right with the main one last, words that come first on the left", () => {
    expect(rule('.actions')).toContain('justify-content: flex-end; gap: 8px;');
    expect(rule('.actions > .hint:first-child')).toContain('margin-right: auto;');
    for (const [file, text] of Object.entries(pages)) {
      expect([file, /justifyContent: 'flex-end'|className="bar"/.test(text)]).toEqual([file, false]);
      // A cancel button never comes after the main one.
      expect([file, /className="(primary|danger)"[^\n]*data-cancel/.test(text)]).toEqual([file, false]);
    }
    expect(pages['../pages/Ask.tsx']).toMatch(/<div className="actions"><button type="button" id="reset"[^\n]*새 대화<\/button><button className="primary" disabled=\{busy && !independent\}>질문하기<\/button><\/div>/);
  });

  it('draws the repeated tools as icon buttons named by their words', () => {
    const slack = pages['../pages/Slack.tsx'];
    expect(slack).toContain('<button type="button" className="icon-btn sm" data-dest="rename" title="이름 변경" aria-label="이름 변경" onClick={() => setRenaming(d.id)}><PencilIcon /></button>');
    // 작업 기록 and 매거진 page with the one shared pager: ‹ and › are icon buttons named 이전 and 다음.
    const ui = pages['../components/ui.tsx'];
    expect(ui).toContain('className="icon-btn sm" data-page={page - 1} title="이전" aria-label="이전"');
    expect(ui).toContain('<PrevIcon /></button>');
    expect(ui).toContain('className="icon-btn sm" data-page={page + 1} title="다음" aria-label="다음"');
    expect(ui).toContain('<NextIcon /></button>');
    for (const page of ['../pages/Runs.tsx', '../pages/Magazine.tsx']) expect(pages[page]).toContain('<Pager page=');
  });
});

describe('로고 별', () => {
  it('draws the star as a centred shape of one size in the top bar, the menu drawer and the sidebar', () => {
    render(<BrandMark />);
    const mark = document.querySelector('.brand-mark') as HTMLElement;
    expect([mark.getAttribute('aria-hidden'), mark.textContent]).toEqual(['true', '']);
    const path = mark.querySelector('svg path')?.getAttribute('d') ?? '';
    expect(mark.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 24 24');
    // Its points touch the four edges of the 24 x 24 box at their middles, so the shape's box is the box's own.
    expect(path).toBe('M12 0C12.9 7.6 16.4 11.1 24 12C16.4 12.9 12.9 16.4 12 24C11.1 16.4 7.6 12.9 0 12C7.6 11.1 11.1 7.6 12 0Z');
    expect(css).toMatch(/^\.brand-mark \{ display: inline-grid; place-items: center; flex: none; width: 26px; height: 26px;/m);
    expect(css).toMatch(/^\.brand-mark svg \{ display: block; width: 14px; height: 14px; fill: currentColor; stroke: none; \}/m);
    // No place sizes the star on its own any more (it used to be a ✦ character of 14px, 20px in the phone top bar).
    expect(css).not.toMatch(/\.brand-mark \{[^}]*font-size/);
    for (const text of Object.values(app)) expect(text).not.toContain('✦</span>');
  });
});

describe('공통 확인창', () => {
  it('wraps long choices and paths without changing the direct input or permission buttons', () => {
    const selector = '.approval.question > .row > button[data-choice]';
    const wide = css.slice(0, css.indexOf('@media (max-width: 640px) {'));
    const rule = wide.split(selector + ' {')[1].split('}')[0];
    for (const declaration of ['min-width: 0;', 'max-width: 100%;', 'height: auto;', 'white-space: normal;', 'overflow-wrap: anywhere;']) {
      expect(rule).toContain(declaration);
    }
    expect(rule).not.toMatch(/(?:^|\s)width: 100%;/);
    const mobile = block('max-width: 640px').split(selector + ' {')[1].split('}')[0];
    expect(mobile).toContain('width: 100%;');
    expect(mobile).toContain('min-height: 44px;');
    expect(css).toContain('.approval .answer-form input { flex: 1; min-width: 0; }');
  });
});
