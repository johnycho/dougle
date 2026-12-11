import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import css from '../app.css?raw';
import { FlowGuide } from '../pages/common';

afterEach(cleanup);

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
    expect(pages['../pages/Ask.tsx']).toMatch(/<div className="actions"><button type="button" id="reset"[^\n]*새 대화<\/button><button className="primary" disabled=\{busy\}>질문하기<\/button><\/div>/);
  });

  it('draws the repeated tools as icon buttons named by their words', () => {
    const bot = pages['../pages/Bot.tsx'];
    expect(bot).toContain('<button type="button" className="icon-btn refresh-btn" data-bot="refresh" title="상태 새로고침" aria-label="상태 새로고침"');
    expect(bot).toContain('<button type="button" className="with-icon refresh-btn" data-bot="refresh" title="재확인" aria-label="재확인" disabled={busy} onClick={() => actions.refreshBot(\'\')}><RefreshIcon />재확인</button>');
    expect(bot).toContain('<button type="button" className="icon-btn sm" data-dest="rename" title="이름 변경" aria-label="이름 변경" onClick={() => setRenaming(d.id)}><PencilIcon /></button>');
    // The connector notice's 재확인 stays words: its sentence names the button.
    expect(bot).toMatch(/className="mini" data-connector-recheck=""[^\n]*>재확인<\/button>/);
    const runs = pages['../pages/Runs.tsx'];
    expect(runs).toContain('className="icon-btn sm" data-page={t.page - 1} title="이전" aria-label="이전"');
    expect(runs).toContain('<PrevIcon /></button>');
    expect(runs).toContain('className="icon-btn sm" data-page={t.page + 1} title="다음" aria-label="다음"');
    expect(runs).toContain('<NextIcon /></button>');
  });
});

describe('모바일 로고', () => {
  it('makes the star as tall as the letters in the phone top bar and leaves the wide logo as it was', () => {
    expect(block('max-width: 860px')).toContain('.topbar .brand-mark { font-size: 20px; line-height: 1; }');
    expect(css).toMatch(/^\.brand-mark \{ [^}]*width: 26px; height: 26px; border-radius: 8px; font-size: 14px;/m);
  });
});
