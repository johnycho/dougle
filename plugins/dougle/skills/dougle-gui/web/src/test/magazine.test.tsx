import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fitFrame, isDate, issueLine, makeState, prepareIssue, verifiedText, type MagazineState } from '../lib/magazine';
import { parseRoute } from '../lib/router';
import { IssueFrame, PageIssue, PageMagazine } from '../pages/Magazine';
import { stubFetch } from './fetchStub';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); location.hash = ''; });
beforeEach(() => { location.hash = '#/magazine'; });

const ISSUES = [
  { no: 2, date: '2026-12-10', title: '입하 확정과 재고', summary: '입하를 확정하면 WMS 재고가 생깁니다.', topics: ['receiving'], systems: ['WMS'], file: '2026-12-10.html', created_at: '', verified: { checked: 42, removed: 3 } },
  { no: 1, date: '2026-12-09', title: '회송 메일', summary: '승인 다음 날 보냅니다.', topics: ['rts-mail'], systems: [], file: '2026-12-09.html', created_at: '' },
];
const state = (extra: Partial<MagazineState> = {}): MagazineState =>
  ({ issues: ISSUES, today: '2026-12-11', today_exists: false, active: null, index_error: null, ...extra });
const HTML = '<!doctype html><html><head><meta charset="utf-8"><style>p{color:red}</style></head><body><article><h1>입하 확정</h1><p class="lead">요약</p><a href="https://wiki.example/x">문서</a></article></body></html>';

describe('매거진 목록', () => {
  it('lists the issues newest first as cards and links each to its page', async () => {
    stubFetch({ '/api/magazine': state() });
    render(<PageMagazine />);
    await screen.findByText('입하 확정과 재고');
    expect([...document.querySelectorAll('.magazine-table thead th')].map(th => th.textContent)).toEqual(['호', '날짜', '제목', '요약']);
    const rows = [...document.querySelectorAll('.magazine-table tbody tr')];
    expect(rows.map(r => r.querySelector('a')?.getAttribute('href'))).toEqual(['#/magazine/2026-12-10', '#/magazine/2026-12-09']);
    const cells = [...rows[0].children] as HTMLElement[];
    expect(cells.map(c => [c.dataset.card ?? null, c.dataset.label])).toEqual([[null, '호'], ['time', ''], ['main', '제목'], [null, '요약']]);
    expect(cells[0].textContent).toBe('제2호');
    expect(rows[0].textContent).toContain('입하를 확정하면 WMS 재고가 생깁니다.');
  });

  it('says so when there is no issue yet', async () => {
    stubFetch({ '/api/magazine': state({ issues: [] }) });
    render(<PageMagazine />);
    expect(await screen.findByText('아직 만든 호가 없습니다.')).toBeTruthy();
  });

  it("starts today's issue and opens its run in 작업 기록", async () => {
    const calls = stubFetch({
      '/api/magazine': state(),
      '/api/runs': (body: unknown) => (body ? { id: 'abcdef123456', kind: 'magazine', status: 'running' } : []),
    });
    render(<PageMagazine />);
    const button = await screen.findByRole('button', { name: '오늘 호 만들기' }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    await act(async () => { fireEvent.click(button); });
    await waitFor(() => expect(location.hash).toBe('#/run/abcdef123456'));
    expect(calls.find(c => c.method === 'POST')).toMatchObject({ url: '/api/runs', body: { kind: 'magazine', input: '2026-12-11' } });
  });

  it("turns the button off while today's issue exists, a run is going or the index is broken", async () => {
    const cases: [Partial<MagazineState>, string][] = [
      [{ today_exists: true, issues: [{ ...ISSUES[0], no: 3, date: '2026-12-11' }, ...ISSUES] }, '제3호 보기'],
      [{ active: { id: 'aaaaaaaaaaaa', kind: 'magazine' } }, '오늘 호를 만드는 중입니다.'],
      [{ active: { id: 'bbbbbbbbbbbb', kind: 'ask' } }, '다른 작업이 실행 중입니다.'],
      [{ index_error: 'magazine_index_invalid' }, '매거진 목록 파일'],
    ];
    for (const [extra, text] of cases) {
      stubFetch({ '/api/magazine': state(extra) });
      render(<PageMagazine />);
      const button = await screen.findByRole('button', { name: '오늘 호 만들기' }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(document.querySelector('.magazine-make')?.textContent).toContain(text);
      cleanup();
    }
  });

  it('keeps the button rule in one place', () => {
    expect(makeState(null, false)).toEqual({ disabled: true, reason: null });
    expect(makeState(state(), false)).toEqual({ disabled: false, reason: null });
    expect(makeState(state(), true)).toEqual({ disabled: true, reason: null });
    expect(makeState(state({ today_exists: true, active: { id: 'x', kind: 'ask' } }), false).reason).toBe('today');
  });
});

describe('매거진 보기', () => {
  it('routes #/magazine/<date> under the 매거진 menu', () => {
    expect(parseRoute('#/magazine/2026-12-11')).toMatchObject({ parts: ['magazine', '2026-12-11'], section: 'magazine' });
    expect(isDate('2026-12-11') && !isDate('2026-02-30') && !isDate('../x') && !isDate('2026-1-1')).toBe(true);
  });

  it('shows the issue in a sandboxed frame that runs no script', async () => {
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith('/api/magazine')) return { ok: true, status: 200, json: async () => state() };
      return { ok: true, status: 200, text: async () => HTML, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetch);
    render(<PageIssue date="2026-12-10" />);
    const frame = await waitFor(() => { const f = document.querySelector('iframe.magazine-frame'); if (!f) throw new Error('no frame'); return f as HTMLIFrameElement; });
    expect(frame.getAttribute('sandbox')?.split(' ').sort()).toEqual(['allow-popups', 'allow-popups-to-escape-sandbox', 'allow-same-origin']);
    expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts');
    expect(frame.getAttribute('srcdoc')).toBe(HTML);
    expect(frame.getAttribute('title')).toBe('입하 확정과 재고');
    expect(document.querySelector('.magazine-meta')?.textContent).toBe('제2호 · 2026-12-10 · 검증 42항목 · 뺀 항목 3');
    expect(fetch.mock.calls.map(c => c[0])).toContain('./api/magazine/2026-12-10');
  });

  it('refuses a date that is not real and shows a missing issue as an error', async () => {
    render(<PageIssue date="2026-13-01" />);
    expect(await screen.findByText(/실제 있는 날짜/)).toBeTruthy();
    cleanup();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.endsWith('/api/magazine')
      ? { ok: true, status: 200, json: async () => state() }
      : { ok: false, status: 404, json: async () => ({ error: 'magazine_not_found' }) })));
    render(<PageIssue date="2026-12-01" />);
    expect(await screen.findByText(/호를 찾지 못했습니다/)).toBeTruthy();
  });

  it('matches the theme and opens only web links, in a new tab', () => {
    const doc = document.implementation.createHTMLDocument('x');
    doc.body.innerHTML = '<a id="w" href="https://wiki.example/x">a</a><a id="j" href="javascript:alert(1)">b</a><a id="h" href="#top">c</a><a id="f" href="file:///etc/hosts">d</a>';
    prepareIssue(doc, 'dark');
    expect(doc.documentElement.getAttribute('data-theme')).toBe('dark');
    const a = (id: string) => doc.getElementById(id) as HTMLAnchorElement;
    expect([a('w').target, a('w').rel]).toEqual(['_blank', 'noopener noreferrer']);
    expect(a('j').hasAttribute('href') || a('f').hasAttribute('href')).toBe(false);
    expect(a('h').getAttribute('href')).toBe('#top');
  });

  it('sizes the frame to its content and again after a screenshot decodes', () => {
    render(<IssueFrame html={HTML} title="t" />);
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    const doc = frame.contentDocument as Document;
    doc.body.innerHTML = '<article><p>본문</p><figure class="screenshot"><img src="data:image/png;base64,iVBORw0KGgo=" alt="화면"></figure></article>';
    let height = 480;
    Object.defineProperty(doc.documentElement, 'scrollHeight', { configurable: true, get: () => height });
    fireEvent.load(frame);
    expect(frame.style.height).toBe('480px');
    expect(doc.documentElement.getAttribute('data-theme')).toBe('light');
    height = 2300;
    fireEvent.load(doc.querySelector('img') as HTMLImageElement);
    expect(frame.style.height).toBe('2300px');
    expect(fitFrame(document.createElement('iframe'))).toBe(0);
  });

  it("reads the skill's last line", () => {
    expect(issueLine('요약입니다.\n{"date":"2026-12-11","no":3,"title":"입하","file":"2026-12-11.html"}')).toEqual({ date: '2026-12-11', no: 3, title: '입하', error: undefined, verified: undefined });
    expect(issueLine('{"date":"2026-12-11","no":3,"title":"입하","file":"2026-12-11.html","verified":{"checked":40,"removed":2}}')?.verified).toEqual({ checked: 40, removed: 2 });
    expect(issueLine('{"date":"2026-12-11","no":3,"verified":{"checked":"40","removed":2}}')?.verified).toBeUndefined();
    expect(verifiedText({ checked: 5, removed: 0 })).toBe('검증 5항목 · 뺀 항목 0');
    expect(verifiedText(null) + verifiedText({ checked: -1, removed: 0 })).toBe('');
    expect(issueLine('{"date":"2026-12-11","error":"no_new_topic: 모두 다룸"}')?.error).toBe('no_new_topic: 모두 다룸');
    expect(issueLine('끝났습니다.')).toBeNull();
    expect(issueLine('{"date":"../x","no":1}')).toBeNull();
  });
});
