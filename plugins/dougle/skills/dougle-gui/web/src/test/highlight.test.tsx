/// <reference types="vite/client" />
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import css from '../app.css?raw';
import { FIND_DELAY_MS, FindBar, Hl, useRangeFind } from '../components/Highlight';
import { SEARCH_DELAY_MS, SearchBox, SearchCount } from '../components/ui';
import {
  carriedSearch, FRAME_MARK_CSS, highlightParts, MARK_COLORS, markTree, matchRanges, searchWords, textRanges, unmarkTree,
} from '../lib/highlight';
import type { Issue, MagazineState } from '../lib/magazine';
import { PageIssue, PageMagazine } from '../pages/Magazine';
import { jobSnippet, PageRun, PageRuns, runsView } from '../pages/Runs';
import { stubFetch } from './fetchStub';

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); vi.stubGlobal('scrollTo', vi.fn()); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); runsView.kind = 'all'; runsView.page = 0; location.hash = ''; });

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const marks = (root: ParentNode = document) => [...root.querySelectorAll('mark.hl')].map(m => m.textContent);

describe('하이라이트 분할', () => {
  it('splits the search at spaces, any case, at most eight words, each once', () => {
    expect(searchWords('  차이  수량 CAPA capa ')).toEqual(['차이', '수량', 'capa']);
    expect(searchWords('a b c d e f g h i j')).toHaveLength(8);
    expect(searchWords('')).toEqual([]);
  });

  it('marks every word any case, merging matches that overlap or touch', () => {
    expect(highlightParts('입고 CAPA 예약은 capa 단위', ['capa'])).toEqual([
      { text: '입고 ', mark: false }, { text: 'CAPA', mark: true }, { text: ' 예약은 ', mark: false },
      { text: 'capa', mark: true }, { text: ' 단위', mark: false }]);
    // "차이" and "이수" overlap in "차이수량": one mark; "수량" touches it: still one.
    expect(matchRanges('차이수량 확인', ['차이', '이수', '수량'])).toEqual([[0, 4]]);
    expect(highlightParts('없는 말', ['차이'])).toEqual([{ text: '없는 말', mark: false }]);
  });

  it('takes the words as plain text: pattern characters match only themselves', () => {
    expect(matchRanges('a.b(1)* 와 axb', ['a.b(1)*'])).toEqual([[0, 7]]);
    expect(matchRanges('axb', ['a.b'])).toEqual([]);
    expect(matchRanges('[x] \\d ^$ |', ['[x]', '\\d', '^$', '|'])).toEqual([[0, 3], [4, 6], [7, 9], [10, 11]]);
  });

  it('draws marks as elements around text, never reading the text as HTML', () => {
    const { container } = render(<p><Hl text={'<b>차이</b> 수량'} words={['차이']} /></p>);
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toBe('<b>차이</b> 수량');
    expect(marks(container)).toEqual(['차이']);
    // No words: the text as it is.
    const { container: plain } = render(<p><Hl text="차이 수량" words={[]} /></p>);
    expect(plain.querySelector('mark')).toBeNull();
  });
});

describe('문서 안 하이라이트', () => {
  const page = () => {
    const doc = new DOMParser().parseFromString(`<html><head><style>.x{content:"차이"}</style></head><body><h1>수량 차이</h1>
      <table><tr><td><a href="#a" title="차이">차이 확인</a></td></tr></table><script>var t = "차이";</script>
      <svg><text>차이</text></svg><p>원래 <b>문장</b> 끝</p></body></html>`, 'text/html');
    return doc;
  };

  it('marks the text of headings, tables and links, never scripts, styles, attributes or drawings', () => {
    const doc = page();
    const before = doc.body.innerHTML;
    const found = markTree(doc.body, ['차이']);
    expect(found.map(m => m.closest('h1, td')?.tagName)).toEqual(['H1', 'TD']);
    expect(doc.querySelector('a')?.getAttribute('title')).toBe('차이');
    expect(doc.querySelector('script mark, svg mark')).toBeNull();
    // Marking again with other words replaces the marks; unmarking gives the text back as it was.
    expect(markTree(doc.body, ['문장']).map(m => m.textContent)).toEqual(['문장']);
    unmarkTree(doc.body);
    expect(doc.body.innerHTML).toBe(before);
  });

  it('finds ranges without touching the page', () => {
    const doc = page();
    const before = doc.body.innerHTML;
    expect(textRanges(doc.body, ['차이']).map(r => r.toString())).toEqual(['차이', '차이']);
    expect(doc.body.innerHTML).toBe(before);
  });

  it('the frame style uses the same colours as the GUI tokens in both themes', () => {
    const token = (block: RegExp, name: string) => (css.match(block)?.[0].match(new RegExp(`--${name}: ([^;]+);`)) || [])[1];
    const light = /:root \{[\s\S]*?\n\}/;
    const dark = /:root\[data-theme="dark"\] \{[\s\S]*?\n\}/;
    for (const [block, c] of [[light, MARK_COLORS.light], [dark, MARK_COLORS.dark]] as const) {
      expect([token(block, 'mark-bg'), token(block, 'mark-fg'), token(block, 'mark-current-bg'), token(block, 'mark-current-fg')])
        .toEqual([c.bg, c.fg, c.currentBg, c.currentFg]);
      expect(FRAME_MARK_CSS).toContain(`background:${c.bg};color:${c.fg}`);
    }
    // The system's dark setting gives the same marks as the dark theme.
    expect(css.match(/:root:not\(\[data-theme\]\) \{[\s\S]*?\n {2}\}/)?.[0]).toContain(`--mark-bg: ${MARK_COLORS.dark.bg};`);
    expect(css).toContain('mark.hl { background: var(--mark-bg); color: var(--mark-fg); border-radius: 3px; padding: 0 1px;');
    expect(css).toContain('::highlight(dougle-hl) { background-color: var(--mark-bg);');
  });
});

describe('목록 검색창', () => {
  it('sends an emptied field at once, without the delay', () => {
    const onSearch = vi.fn();
    render(<SearchBox value="회송" onSearch={onSearch} label="검색" placeholder="p" />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    expect(onSearch.mock.calls).toEqual([['']]);
  });

  it('says how many matched, 검색 중 while asking, 검색 결과 없음 for none, nothing without words', () => {
    const text = (el: JSX.Element) => { const { container } = render(el); const t = container.textContent; cleanup(); return t; };
    expect(text(<SearchCount q="" busy={false} total={3} />)).toBe('');
    expect(text(<SearchCount q="회송" busy total={3} />)).toBe('검색 중');
    expect(text(<SearchCount q="회송" busy={false} total={12} />)).toBe('검색 결과 12건');
    expect(text(<SearchCount q="회송" busy={false} total={0} />)).toBe('검색 결과 없음');
  });

  it('stays at the top of the screen with the count, under the phone top bar; the page switch does not', () => {
    const rule = (selector: string) => css.split('\n').find(line => line.startsWith(`${selector} {`)) ?? '';
    expect(rule('.search-bar')).toContain('position: sticky; top: var(--topbar-h, 0px);');
    expect(rule('.find-bar')).toContain('position: sticky; top: var(--topbar-h, 0px);');
    expect(rule('.pager')).not.toContain('sticky');
  });
});

const RUN = (n: number, title: string, extra: object = {}) => ({ id: String(n).padStart(12, '0'), kind: 'ask', phase: 'run', title, status: 'done', created: 1796800000 - n, ...extra });

describe('작업 기록 목록 하이라이트', () => {
  it('marks the words in the titles and shows the line where a title lacks them', async () => {
    const hits = [RUN(1, '회송 메일 시각'), RUN(2, '배치 확인', { snippet: '…회송 메일은 09:00에…' })];
    stubFetch({ '/api/runs': (_: unknown, url: string) => (url.includes('q=') ? hits : [RUN(1, 'x')]) });
    render(<PageRuns q="회송 메일" />);
    await flush();
    const rows = [...document.querySelectorAll('.runs-table tbody tr')];
    expect(marks(rows[0])).toEqual(['회송', '메일']);
    expect(rows[0].querySelector('[data-snippet]')).toBeNull();
    expect(rows[1].querySelector('[data-snippet]')?.textContent).toBe('…회송 메일은 09:00에…');
    expect(marks(rows[1])).toEqual(['회송', '메일']);
    // A row opens its run with the words, for its search bar.
    expect(rows[0].querySelector('a')?.getAttribute('href')).toBe('#/run/000000000001?q=%ED%9A%8C%EC%86%A1%20%EB%A9%94%EC%9D%BC');
    expect(document.querySelector('[data-search-count]')?.textContent).toBe('검색 결과 2건');
  });

  it("takes a later run's line for a job whose first run's title lacks the words", () => {
    const root = RUN(1, '게시 준비') as never;
    const confirm = { ...RUN(2, '게시', { root: '000000000001', snippet: '커밋 abc1234' }) } as never;
    expect(jobSnippet([root, confirm], root, ['abc1234'])).toBe('커밋 abc1234');
    expect(jobSnippet([root, confirm], root, ['게시'])).toBe('');
  });

  it('an emptied field brings the whole list back at once, and a late answer to old words is ignored', async () => {
    const all = [RUN(1, '질문 하나'), RUN(2, '질문 둘')];
    let answer: (v: unknown) => void = () => {};
    stubFetch({ '/api/runs': (_: unknown, url: string) => (url.includes('q=') ? new Promise(done => { answer = done; }) : all) });
    render(<PageRuns />);
    await flush();
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: '질문' } });
    await wait(SEARCH_DELAY_MS);
    expect(document.querySelector('[data-search-count]')?.textContent).toBe('검색 중');
    // Cleared before the answer comes: the whole list, no count, no marks, the address without q.
    location.hash = '#/runs?q=x';
    fireEvent.change(input, { target: { value: '' } });
    expect(document.querySelectorAll('.runs-table tbody tr')).toHaveLength(2);
    expect(document.querySelector('[data-search-count]')).toBeNull();
    expect(location.hash).toBe('#/runs');
    await flush();
    answer([RUN(9, '늦은 질문')]);
    await flush();
    expect([...document.querySelectorAll('.runs-table tbody a')].map(a => a.textContent)).toEqual(['질문 하나', '질문 둘']);
    expect(marks()).toEqual([]);
  });
});

const ISSUE = (n: number, title: string, snippet?: string): Issue => ({ id: String(7000 + n), no: n, date: '2026-12-11', title, version: 1, created: '', updated: '', url: '', ...(snippet ? { snippet } : {}) });
const STATE = (issues: Issue[], extra: Partial<MagazineState> = {}): MagazineState => ({
  configured: true, reason: null, issues, error: null, stale: false, service: 's', config: 'c', ...extra,
});

describe('매거진 목록 하이라이트', () => {
  it('marks the title, or shows the line of the text where the words are', async () => {
    const found = [ISSUE(1, '입고 CAPA 예약'), ISSUE(2, '재고실사', '…장부와 실제의 차이 수량을 다시…')];
    stubFetch({ '/api/magazine': (_: unknown, url: string) => (url.includes('q=') ? STATE(found, { q: '차이 수량', unsearched: 2 }) : STATE([])) });
    render(<PageMagazine q="차이 수량" />);
    await flush();
    const rows = [...document.querySelectorAll('.magazine-table tbody tr')];
    expect(rows[1].querySelector('[data-snippet]')?.textContent).toBe('…장부와 실제의 차이 수량을 다시…');
    expect(marks(rows[1])).toEqual(['차이', '수량']);
    expect(rows[1].querySelector('a')?.getAttribute('href')).toBe('#/magazine/7002?q=%EC%B0%A8%EC%9D%B4%20%EC%88%98%EB%9F%89');
    expect(document.querySelector('[data-search-count]')?.textContent).toBe('검색 결과 2건 · 2개 매거진은 본문을 검색하지 못함');
  });

  it('an emptied field shows the whole list at once, first page, without marks', async () => {
    const all = STATE([ISSUE(1, '입고 CAPA 예약'), ISSUE(2, '재고실사')]);
    stubFetch({ '/api/magazine': (_: unknown, url: string) => (url.includes('q=') ? STATE([all.issues[0]], { q: 'capa' }) : all) });
    render(<PageMagazine />);
    await flush();
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'capa' } });
    await wait(SEARCH_DELAY_MS);
    await flush();
    expect(marks()).toEqual(['CAPA']);
    fireEvent.change(input, { target: { value: '' } });
    expect(document.querySelectorAll('.magazine-table tbody tr')).toHaveLength(2);
    expect(marks()).toEqual([]);
    expect(document.querySelector('[data-search-count]')).toBeNull();
  });
});

describe('상세 검색창', () => {
  // A clock that moves only when a test moves it. With shouldAdvanceTime (the file's default) the fake clock also
  // follows real time in 20ms steps, so on a slow runner a step taken between typing and `wait(FIND_DELAY_MS - 1)`
  // fired the 150ms delay early and "not called yet" failed now and then. Every wait here is an explicit
  // advanceTimersByTimeAsync (`wait`, `flush`); no test in this block waits on real time.
  beforeEach(() => { vi.useRealTimers(); vi.useFakeTimers(); });

  const bar =(props: Partial<Parameters<typeof FindBar>[0]> = {}) => {
    const onChange = vi.fn();
    const onMove = vi.fn();
    const view = render(<FindBar value="" onChange={onChange} count={0} index={0} onMove={onMove} label="찾기" {...props} />);
    return { onChange, onMove, view, input: screen.getByRole('searchbox', { name: '찾기' }) as HTMLInputElement };
  };

  it('sends the words 150ms after typing, an emptied field at once; Enter goes on, Shift+Enter back; × clears', async () => {
    const { onChange, onMove, input } = bar({ value: '차이', count: 12, index: 2 });
    expect(input.value).toBe('차이');
    expect(document.querySelector('[data-find-count]')?.textContent).toBe('3/12곳');
    fireEvent.change(input, { target: { value: '차이 수량' } });
    await wait(FIND_DELAY_MS - 1);
    expect(onChange).not.toHaveBeenCalled();
    await wait(1);
    expect(onChange.mock.calls).toEqual([['차이 수량']]);
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(onMove.mock.calls).toEqual([[1], [-1]]);
    fireEvent.click(screen.getByRole('button', { name: '검색어 지우기' }));
    expect(input.value).toBe('');
    expect(onChange.mock.calls.at(-1)).toEqual(['']);
  });

  it('says 없음 when the words are nowhere, and shows nothing without words', () => {
    bar({ value: '없는말', count: 0 });
    expect(document.querySelector('[data-find-count]')?.textContent).toBe('없음');
    expect((screen.getByRole('button', { name: '다음 검색어' }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    bar();
    expect(document.querySelector('[data-find-count]')).toBeNull();
  });

  function Live({ q, text }: { q: string; text: string }) {
    const root = useRef<HTMLDivElement>(null);
    const found = useRangeFind(root, q);
    return <><output>{`${found.count}:${found.index}`}</output><button type="button" onClick={() => found.move(1)}>다음</button><div ref={root}><p>{text}</p><button type="button">차이</button></div></>;
  }

  it('counts the matches on a page React redraws, follows new content, and leaves the nodes alone', async () => {
    const view = render(<Live q="차이" text="차이 하나, 차이 둘" />);
    expect(screen.getByRole('status').textContent).toBe('2:0');
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    expect(screen.getByRole('status').textContent).toBe('2:1');
    const html = document.querySelector('p')?.outerHTML;
    expect(html).toBe('<p>차이 하나, 차이 둘</p>');
    // A running job adds text: searched again, the current match kept.
    view.rerender(<Live q="차이" text="차이 하나, 차이 둘, 차이 셋" />);
    await wait(150);
    expect(screen.getByRole('status').textContent).toBe('3:1');
    view.rerender(<Live q="" text="차이" />);
    expect(screen.getByRole('status').textContent).toBe('0:0');
  });

  it("a run page's search goes into its address and back to the list, which then searches it", async () => {
    stubFetch({ '/api/runs': [] });
    location.hash = '#/run/000000000001?q=%ED%9A%8C%EC%86%A1';
    render(<PageRun runId="000000000001" q="회송" />);
    await flush();
    const input = screen.getByRole('searchbox', { name: '이 작업에서 찾기' }) as HTMLInputElement;
    expect(input.value).toBe('회송');
    fireEvent.change(input, { target: { value: '메일' } });
    await wait(FIND_DELAY_MS);
    expect(location.hash).toBe('#/run/000000000001?q=%EB%A9%94%EC%9D%BC');
    expect(screen.getByRole('link', { name: '← 작업 기록' }).getAttribute('href')).toBe('#/runs?q=%EB%A9%94%EC%9D%BC');
    // The browser's back button opens the list with the old words: it searches the new ones instead.
    expect(carriedSearch('runs', '회송')).toBe('메일');
    // Emptied: nothing marked and the whole list when going back.
    fireEvent.change(input, { target: { value: '' } });
    expect(location.hash).toBe('#/run/000000000001');
    expect(carriedSearch('runs', '회송')).toBe('');
  });

  it("an issue page's search bar has the list's words and carries changed ones back", async () => {
    stubFetch({ '/api/magazine': STATE([ISSUE(1, '재고실사')]) });
    render(<PageIssue route="7001" q="차이" />);
    await flush();
    const input = screen.getByRole('searchbox', { name: '이 매거진에서 찾기' }) as HTMLInputElement;
    expect(input.value).toBe('차이');
    expect(location.hash).toBe('#/magazine/7001?q=%EC%B0%A8%EC%9D%B4');
    fireEvent.change(input, { target: { value: 'PDA' } });
    await wait(FIND_DELAY_MS);
    expect(location.hash).toBe('#/magazine/7001?q=PDA');
    expect(screen.getByRole('link', { name: '← 매거진' }).getAttribute('href')).toBe('#/magazine?q=PDA');
    expect(carriedSearch('magazine', '차이')).toBe('PDA');
  });
});
