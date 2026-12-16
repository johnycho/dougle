/// <reference types="vite/client" />
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import css from '../app.css?raw';
import { LIST_PAGE_SIZE, SEARCH_DELAY_MS, SearchBox } from '../components/ui';
import type { Issue, MagazineState } from '../lib/magazine';
import { PageMagazine } from '../pages/Magazine';
import { PageRuns, runsView } from '../pages/Runs';
import { stubFetch } from './fetchStub';

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); vi.stubGlobal('scrollTo', vi.fn()); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); runsView.kind = 'all'; runsView.page = 0; location.hash = ''; });

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const type = async (input: HTMLElement, text: string) => {
  fireEvent.change(input, { target: { value: text } });
  await act(async () => { await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS); });
};

describe('검색창', () => {
  it('sends the words 300ms after the typing stops, or at once on Enter, once per change', async () => {
    const onSearch = vi.fn();
    render(<SearchBox value="" onSearch={onSearch} label="검색" placeholder="p" />);
    const input = screen.getByRole('searchbox', { name: '검색' });
    fireEvent.change(input, { target: { value: '회' } });
    act(() => { vi.advanceTimersByTime(200); });
    fireEvent.change(input, { target: { value: '회송 ' } });
    act(() => { vi.advanceTimersByTime(SEARCH_DELAY_MS - 1); });
    expect(onSearch).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onSearch.mock.calls).toEqual([['회송']]);
    fireEvent.change(input, { target: { value: '회송 메일' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    expect(onSearch.mock.calls).toEqual([['회송'], ['회송 메일']]);
    act(() => { vi.advanceTimersByTime(SEARCH_DELAY_MS); });
    expect(onSearch).toHaveBeenCalledTimes(2);
  });

  it('looks the same on both lists and fits a phone', () => {
    const rule = (selector: string) => css.split('\n').find(line => line.startsWith(`${selector} {`)) ?? '';
    expect(rule('.list-search input[type=search]')).toContain('min-width: 0; padding-left: 36px;');
    expect(css).toMatch(/^input\[type=text\], input\[type=search\], textarea \{ width: 100%;/m);
    expect(rule('.pager')).toContain('justify-content: center;');
  });
});

const RUN = (n: number, title: string, kind = 'ask') => ({ id: String(n).padStart(12, '0'), kind, phase: 'run', title, status: 'done', created: 1796800000 - n });

describe('작업 기록 검색', () => {
  it('asks the server for the words, keeps them in the address, and the chips and pages work on the result', async () => {
    location.hash = '#/runs';
    const all = Array.from({ length: 25 }, (_, n) => RUN(n + 1, `질문 ${n + 1}`));
    const hits = [RUN(3, '회송 메일 시각'), RUN(4, '회송 배치', 'connect')];
    const calls = stubFetch({ '/api/runs': (_: unknown, url: string) => (url.includes('q=') ? hits : all) });
    render(<PageRuns />);
    await flush();
    expect(document.querySelectorAll('.runs-table tbody tr')).toHaveLength(LIST_PAGE_SIZE);
    expect([...document.querySelectorAll('.pager button')].map(b => b.getAttribute('aria-label') || b.textContent)).toEqual(['이전', '1', '2', '다음']);
    const input = screen.getByRole('searchbox', { name: '작업 기록 검색' });
    input.focus();
    await type(input, '회송');
    await flush();
    expect(calls.map(c => c.url).at(-1)).toBe('/api/runs?q=%ED%9A%8C%EC%86%A1');
    expect(location.hash).toBe('#/runs?q=%ED%9A%8C%EC%86%A1');
    expect([...document.querySelectorAll('.runs-table tbody a')].map(a => a.textContent)).toEqual(['회송 메일 시각', '회송 배치']);
    expect(document.querySelector('.pager')).toBeNull();
    // The type chips count within the result.
    expect([...document.querySelectorAll('.filter-chip')].map(b => b.textContent)).toEqual(['전체2', '질문1', '연결1']);
    // The field keeps the focus: a search does not move it to the page.
    expect(document.activeElement).toBe(input);
  });

  it('opens with the words of its address and says when nothing matches', async () => {
    stubFetch({ '/api/runs': (_: unknown, url: string) => (url.includes('q=') ? [] : [RUN(1, 'x')]) });
    render(<PageRuns q="없는 말" />);
    await flush();
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('없는 말');
    expect(screen.getByText('"없는 말"에 맞는 작업이 없습니다.')).toBeTruthy();
  });
});

const ISSUE = (n: number): Issue => ({ id: String(7000 + n), no: n, date: `2026-11-${String(30 - n).padStart(2, '0')}`, title: `호 ${n}`, version: 1, created: '', updated: '', url: '' });
const STATE = (issues: Issue[], extra: Partial<MagazineState> = {}): MagazineState => ({
  configured: true, reason: null, issues, error: null, stale: false, service: 's', config: 'c', ...extra,
});

describe('매거진 검색과 페이지', () => {
  it('pages the list like 작업 기록 and searches title and text on the server, the words kept in the address', async () => {
    location.hash = '#/magazine';
    const issues = Array.from({ length: 23 }, (_, n) => ISSUE(n + 1));
    const calls = stubFetch({ '/api/magazine': (_: unknown, url: string) => (url.includes('q=') ? STATE([issues[4]], { q: '실사', unsearched: 1 }) : STATE(issues)) });
    render(<PageMagazine />);
    await flush();
    expect(document.querySelectorAll('.magazine-table tbody tr')).toHaveLength(LIST_PAGE_SIZE);
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    expect([...document.querySelectorAll('.magazine-table tbody a')].map(a => a.textContent)).toEqual(['호 21', '호 22', '호 23']);
    expect(document.querySelector('.pager [aria-current="page"]')?.textContent).toBe('2');
    await type(screen.getByRole('searchbox', { name: '매거진 검색' }), '실사');
    await flush();
    expect(calls.map(c => c.url).at(-1)).toBe('/api/magazine?q=%EC%8B%A4%EC%82%AC');
    expect(location.hash).toBe('#/magazine?q=%EC%8B%A4%EC%82%AC');
    // A new search starts again on page 1.
    expect([...document.querySelectorAll('.magazine-table tbody a')].map(a => a.textContent)).toEqual(['호 5']);
    // The count of all the issues found, with those matched by their title only because their text was unread.
    expect(document.querySelector('[data-search-count]')?.textContent).toBe('검색 결과 1건 · 1개 매거진은 본문을 검색하지 못함');
  });

  // The magazine's parent page announces the next issue ("다음 매거진 예정"); the list shows it between the search box
  // and the list as a highlighted band, only while no words are searched.
  it('shows the next issue between the search box and the list, as text, and hides it while words are searched', async () => {
    const next = { title: '입고 예정은 언제 확정되나요? <b>굵게</b>', description: '「입고 CAPA 예약」에서 예정 확정 부분을 자세히 봅니다.' };
    const issues = Array.from({ length: 3 }, (_, n) => ISSUE(n + 1));
    stubFetch({ '/api/magazine': (_: unknown, url: string) => (url.includes('q=') ? STATE([issues[0]], { q: '실사', next }) : STATE(issues, { next })) });
    render(<PageMagazine />);
    await flush();
    const band = document.querySelector('.magazine-next') as HTMLElement;
    expect([...(document.querySelector('.panel')?.children || [])].slice(0, 3).map(el => el.className)).toEqual(['search-bar', 'magazine-next', 'table-scroll']);
    expect([band.tagName, band.getAttribute('aria-label')]).toEqual(['SECTION', '다음 매거진 예정']);
    expect([...band.children].map(el => [el.className, el.textContent])).toEqual([
      ['magazine-next-label', '다음 매거진'], ['magazine-next-title', next.title], ['magazine-next-desc', next.description]]);
    // Text only: written markup stays words.
    expect(band.querySelector('b')).toBeNull();
    // Searching hides it; emptying the search box brings it back with the whole list.
    await type(screen.getByRole('searchbox', { name: '매거진 검색' }), '실사');
    await flush();
    expect(document.querySelector('.magazine-next')).toBeNull();
    await type(screen.getByRole('searchbox', { name: '매거진 검색' }), '');
    await flush();
    expect(document.querySelector('.magazine-next .magazine-next-title')?.textContent).toBe(next.title);
    cleanup();
    // Opened with search words (from the address): not shown.
    stubFetch({ '/api/magazine': STATE([issues[0]], { q: '실사', next }) });
    render(<PageMagazine q="실사" />);
    await flush();
    expect(document.querySelector('.magazine-next')).toBeNull();
  });

  it('shows no band without an announcement, and a title without a description alone', async () => {
    for (const next of [null, undefined]) {
      stubFetch({ '/api/magazine': STATE([ISSUE(1)], next === null ? { next } : {}) });
      render(<PageMagazine />);
      await flush();
      expect(document.querySelector('.magazine-table')).not.toBeNull();
      expect(document.querySelector('.magazine-next')).toBeNull();
      cleanup();
    }
    // Shown above an empty list too: the next issue is coming even before the first one.
    stubFetch({ '/api/magazine': STATE([], { next: { title: '첫 매거진', description: null } }) });
    render(<PageMagazine />);
    await flush();
    expect([...document.querySelectorAll('.magazine-next > *')].map(el => el.className)).toEqual(['magazine-next-label', 'magazine-next-title']);
    expect(screen.getByText('아직 게시된 매거진이 없습니다.')).toBeTruthy();
  });

  it('draws the band from the theme tokens: the accent\'s soft colour, a line on its left, words that wrap', () => {
    const rule = (selector: string) => css.split('\n').find(line => line.startsWith(`${selector} {`)) ?? '';
    expect(rule('.magazine-next')).toContain('border-left: 4px solid var(--accent);');
    expect(rule('.magazine-next')).toContain('background: var(--accent-soft);');
    expect(rule('.magazine-next-label')).toContain('color: var(--accent);');
    expect(rule('.magazine-next-title')).toContain('font-weight: 700;');
    expect(rule('.magazine-next-desc')).toContain('color: var(--muted);');
    // No colour of its own (dark mode repaints the tokens), and nothing is cut.
    const band = css.split('\n').filter(line => line.startsWith('.magazine-next')).join('\n');
    expect(band.match(/#[0-9a-f]{3,6}\b|rgba?\(/gi)).toBeNull();
    expect(band).not.toMatch(/ellipsis|nowrap|line-clamp/);
  });

  it('says when no issue matches, and refreshes the search with the arrow', async () => {
    const calls = stubFetch({ '/api/magazine': STATE([], { q: '없는 말' }) });
    render(<PageMagazine q="없는 말" />);
    await flush();
    expect(screen.getByText('"없는 말"에 맞는 매거진이 없습니다.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '새로 고침' }));
    await flush();
    expect(calls.map(c => c.url)).toEqual(['/api/magazine?q=%EC%97%86%EB%8A%94+%EB%A7%90', '/api/magazine?refresh=1&q=%EC%97%86%EB%8A%94+%EB%A7%90']);
  });
});
