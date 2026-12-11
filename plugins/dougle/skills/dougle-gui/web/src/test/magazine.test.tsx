import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fitFrame, fitIssueToPhone, fitZoom, frameError, PHONE_CSS, PHONE_STYLE_ID, ZOOM_CLASS, ZOOM_HIT_CLASS, isDate, issueLine, issuePath, issueSrc, issueTopic, routeDate, sameAddress, makeState, prepareIssue, verifiedText, type MagazineState } from '../lib/magazine';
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
// jsdom does not load a frame's address: the test writes the issue into the frame's document itself.
function fill(frame: HTMLIFrameElement, body: string): Document {
  const doc = frame.contentDocument as Document;
  if (!doc.documentElement) doc.appendChild(doc.createElement('html'));
  if (!doc.body) doc.documentElement.appendChild(doc.createElement('body'));
  doc.body.innerHTML = body;
  return doc;
}

describe('매거진 목록', () => {
  it('lists the issues newest first as cards and links each to its page', async () => {
    stubFetch({ '/api/magazine': state() });
    render(<PageMagazine />);
    await screen.findByText('입하를 확정하면 WMS 재고가 생깁니다.');
    expect([...document.querySelectorAll('.magazine-table thead th')].map(th => th.textContent)).toEqual(['호', '날짜', '제목', '요약']);
    const rows = [...document.querySelectorAll('.magazine-table tbody tr')];
    // Each issue's address carries its topic (made from the title when its file has none).
    expect(rows.map(r => decodeURIComponent(r.querySelector('a')?.getAttribute('href') || ''))).toEqual(['#/magazine/2026-12-10_입하-확정과-재고', '#/magazine/2026-12-09_회송-메일']);
    const cells = [...rows[0].children] as HTMLElement[];
    expect(cells.map(c => [c.dataset.card ?? null, c.dataset.label])).toEqual([[null, '호'], ['time', ''], ['main', '제목'], [null, '요약']]);
    expect(cells[0].textContent).toBe('제2호');
    expect(rows.map(r => r.querySelector('a')?.textContent)).toEqual(['입하 확정과 재고', '회송 메일']);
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

describe('작성 중인 호', () => {
  const DRAFT = { date: '2026-12-11', no: 3, title: '재고실사: 하루 작업', file: '2026-12-11_재고실사.html' };

  it('keeps drafts out of the list and offers them folded, as previews', async () => {
    stubFetch({ '/api/magazine': state({ drafts: [DRAFT, { date: '2026-12-08', no: 4, title: '', file: '2026-12-08.html' }] }) });
    render(<PageMagazine />);
    await screen.findByText('입하 확정과 재고');
    expect([...document.querySelectorAll('.magazine-table tbody tr')].length).toBe(2);
    expect(document.querySelector('.magazine-table')?.textContent).not.toContain('재고실사');
    const fold = document.querySelector('details.magazine-drafts') as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    expect(fold.querySelector('summary')?.textContent).toBe('작성 중 2건');
    const links = [...fold.querySelectorAll('li')];
    expect(links.map(l => l.querySelector('a')?.textContent)).toEqual(['제3호 · 2026-12-11 · 재고실사: 하루 작업', '제4호 · 2026-12-08 · 2026-12-08']);
    expect(decodeURIComponent(links[0].querySelector('a')?.getAttribute('href') || '')).toBe('#/magazine/2026-12-11_재고실사');
    expect(links.every(l => l.querySelector('.chip')?.textContent === '미리 보기')).toBe(true);
  });

  it("shows no fold without drafts, and counts today's draft as today's issue", async () => {
    stubFetch({ '/api/magazine': state() });
    render(<PageMagazine />);
    await screen.findByText('입하 확정과 재고');
    expect(document.querySelector('.magazine-drafts')).toBeNull();
    cleanup();
    stubFetch({ '/api/magazine': state({ today_exists: true, drafts: [DRAFT] }) });
    render(<PageMagazine />);
    const button = await screen.findByRole('button', { name: '오늘 호 만들기' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(document.querySelector('.magazine-make')?.textContent).toContain('오늘 호를 작성 중입니다. 제3호 미리 보기');
  });

  it('opens a draft at its address as a preview', async () => {
    location.hash = '#/magazine/2026-12-11';
    stubFetch({ '/api/magazine': state({ drafts: [DRAFT] }) });
    render(<PageIssue route="2026-12-11" />);
    const frame = await waitFor(() => { const f = document.querySelector('iframe.magazine-frame'); if (!f) throw new Error('no frame'); return f as HTMLIFrameElement; });
    expect(frame.getAttribute('src')).toBe('./api/magazine/2026-12-11');
    expect(document.querySelector('.magazine-preview')?.textContent).toContain('미리 보기입니다');
    expect(document.querySelector('.magazine-meta')?.textContent).toBe('제3호 · 2026-12-11');
    expect(decodeURIComponent(location.hash)).toBe('#/magazine/2026-12-11_재고실사');
  });

  it("reads a draft from the skill's last line, so the run's link says 미리 보기", () => {
    expect(issueLine('{"date":"2026-12-11","no":3,"title":"재고실사","file":"2026-12-11_재고실사.html","state":"draft"}')?.draft).toBe(true);
    expect(issueLine('{"date":"2026-12-11","no":3,"title":"재고실사","file":"2026-12-11_재고실사.html"}')?.draft).toBeUndefined();
  });
});

describe('매거진 보기', () => {
  it('routes #/magazine/<date> under the 매거진 menu', () => {
    expect(parseRoute('#/magazine/2026-12-11')).toMatchObject({ parts: ['magazine', '2026-12-11'], section: 'magazine' });
    expect(isDate('2026-12-11') && !isDate('2026-02-30') && !isDate('../x') && !isDate('2026-1-1')).toBe(true);
  });

  it('shows the issue in a sandboxed frame loaded from its own address, so its in-page links stay inside it', async () => {
    const calls = stubFetch({ '/api/magazine': state() });
    render(<PageIssue route="2026-12-10" />);
    const frame = await waitFor(() => { const f = document.querySelector('iframe.magazine-frame'); if (!f) throw new Error('no frame'); return f as HTMLIFrameElement; });
    expect(frame.getAttribute('sandbox')?.split(' ').sort()).toEqual(['allow-popups', 'allow-popups-to-escape-sandbox', 'allow-same-origin']);
    expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts');
    expect(frame.getAttribute('src')).toBe('./api/magazine/2026-12-10');
    expect(frame.hasAttribute('srcdoc')).toBe(false);
    expect(frame.getAttribute('title')).toBe('입하 확정과 재고');
    expect(document.querySelector('.magazine-meta')?.textContent).toBe('제2호 · 2026-12-10 · 검증 42항목 · 뺀 항목 3');
    // The page itself is fetched once, by the frame; the GUI only reads the list.
    expect(calls.map(c => c.url)).toEqual(['/api/magazine']);
  });

  it('puts the access token in the frame address, since a frame sends no header', () => {
    sessionStorage.setItem('dougle-gui-token', 'tok_123');
    try { expect(issueSrc('2026-12-10')).toBe('./api/magazine/2026-12-10?token=tok_123'); }
    finally { sessionStorage.removeItem('dougle-gui-token'); }
    expect(issueSrc('2026-12-10')).toBe('./api/magazine/2026-12-10');
  });

  it('refuses a date that is not real and shows a missing issue as an error', async () => {
    render(<PageIssue route="2026-13-01" />);
    expect(await screen.findByText(/실제 있는 날짜/)).toBeTruthy();
    cleanup();
    stubFetch({ '/api/magazine': state() });
    render(<PageIssue route="2026-12-01" />);
    expect(await screen.findByText(/호를 찾지 못했습니다/)).toBeTruthy();
    expect(document.querySelector('iframe')).toBeNull();
    cleanup();
    stubFetch({ '/api/magazine': state({ issues: [], index_error: 'magazine_index_invalid' }) });
    render(<PageIssue route="2026-12-10" />);
    expect(await screen.findByText(/매거진 목록 파일/)).toBeTruthy();
  });

  it('shows an error answer that reaches the frame instead of the page', async () => {
    const json = (text: string) => ({ contentType: 'application/json', body: { textContent: text } }) as unknown as Document;
    expect(frameError(json('{"error":"invalid_token"}'))).toBe('invalid_token');
    expect(frameError(json('oops'))).toBe('magazine_not_found');
    expect(frameError(document.implementation.createHTMLDocument('x'))).toBeNull();
    const onError = vi.fn();
    render(<IssueFrame src="./api/magazine/2026-12-10" title="t" onError={onError} />);
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    Object.defineProperty(frame, 'contentDocument', { configurable: true, get: () => json('{"error":"magazine_not_found"}') });
    fireEvent.load(frame);
    expect(onError).toHaveBeenCalledWith('magazine_not_found');
  });

  it('follows an in-page link on the GUI page, again when the same link is followed twice', async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    render(<IssueFrame src="./api/magazine/2026-12-10" title="t" />);
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    const doc = fill(frame, '<article><h2 id="s3">3. 용어</h2><table><tbody><tr id="item-102"><td>102</td></tr></tbody></table></article>');
    fireEvent.load(frame);
    frame.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
    (doc.getElementById('item-102') as HTMLElement).getBoundingClientRect = () => ({ top: 900 }) as DOMRect;
    const win = frame.contentWindow as Window;
    win.location.hash = '#item-102';
    await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(1));
    expect(scrollTo.mock.calls[0][0]).toMatchObject({ top: 988 });
    expect(win.location.hash).toBe('');
    win.location.hash = '#item-102';
    await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(2));
    win.location.hash = '#missing';
    await new Promise(r => setTimeout(r, 400));
    expect(scrollTo).toHaveBeenCalledTimes(2);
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
    render(<IssueFrame src="./api/magazine/2026-12-10" title="t" />);
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    const doc = fill(frame, '<article><p>본문</p><figure class="screenshot"><img src="data:image/png;base64,iVBORw0KGgo=" alt="화면"></figure></article>');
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

  it('puts the topic in an issue address the way the file name does, from the file or else the title', () => {
    expect(issueTopic({ date: '2026-12-11', title: '재고실사: 장부 수량과 실제 수량을 맞추는 하루 작업', file: '2026-12-11.html' })).toBe('재고실사');
    expect(issueTopic({ date: '2026-12-11', title: '다른 제목', file: '2026-12-11_재고실사.html' })).toBe('재고실사');
    expect(issueTopic({ date: '2026-12-11', title: '입하 / 확정 * "조건" | 정리' })).toBe('입하-확정-조건-정리');
    expect(issueTopic({ date: '2026-12-11', title: '  .회송 메일. ' })).toBe('회송-메일');
    expect(Array.from(issueTopic({ date: '2026-12-11', title: '가'.repeat(60) })).length).toBe(40);
    expect(issueTopic({ date: '2026-12-11', title: '???' })).toBe('');
    expect(decodeURIComponent(issuePath({ date: '2026-12-11', title: '재고실사: 하루 작업', file: '2026-12-11.html' }))).toBe('#/magazine/2026-12-11_재고실사');
    expect(issuePath({ date: '2026-12-11', title: '' })).toBe('#/magazine/2026-12-11');
    // A run's last line carries the file name, so its link has the same address.
    const line = issueLine('끝났습니다.\n{"date":"2026-12-11","no":1,"title":"재고실사: 하루","file":"2026-12-11_재고실사.html"}');
    expect(decodeURIComponent(issuePath(line!))).toBe('#/magazine/2026-12-11_재고실사');
    expect(routeDate('2026-12-11_재고실사') + routeDate('2026-12-11')).toBe('2026-12-112026-12-11');
    expect(sameAddress('#/magazine/2026-12-11_%EC%9E%AC%EA%B3%A0%EC%8B%A4%EC%82%AC', '#/magazine/2026-12-11_재고실사')).toBe(true);
    // The router decodes the Korean of an address, and a stray % does not break it.
    expect(parseRoute('#/magazine/2026-12-11_%EC%9E%AC%EA%B3%A0%EC%8B%A4%EC%82%AC').parts).toEqual(['magazine', '2026-12-11_재고실사']);
    expect(parseRoute('#/magazine/2026-12-11_%E0%A4%A').parts[1]).toBe('2026-12-11_%E0%A4%A');
  });

  it('opens an issue from an old date-only address or a changed topic, and sets the current address', async () => {
    for (const route of ['2026-12-10', '2026-12-10_예전-주제', '2026-12-10_입하-확정과-재고']) {
      location.hash = `#/magazine/${encodeURIComponent(route)}`;
      stubFetch({ '/api/magazine': state() });
      render(<PageIssue route={route} />);
      const frame = await waitFor(() => { const f = document.querySelector('iframe.magazine-frame'); if (!f) throw new Error('no frame'); return f as HTMLIFrameElement; });
      // The page and its frame still use the date: the API path has no topic.
      expect(frame.getAttribute('src')).toBe('./api/magazine/2026-12-10');
      expect(decodeURIComponent(location.hash)).toBe('#/magazine/2026-12-10_입하-확정과-재고');
      cleanup();
    }
  });

  it("reads the skill's last line", () => {
    expect(issueLine('요약입니다.\n{"date":"2026-12-11","no":3,"title":"입하","file":"2026-12-11.html"}')).toEqual({ date: '2026-12-11', no: 3, title: '입하', file: '2026-12-11.html', error: undefined, verified: undefined });
    expect(issueLine('{"date":"2026-12-11","no":3,"title":"입하","file":"2026-12-11.html","verified":{"checked":40,"removed":2}}')?.verified).toEqual({ checked: 40, removed: 2 });
    expect(issueLine('{"date":"2026-12-11","no":3,"verified":{"checked":"40","removed":2}}')?.verified).toBeUndefined();
    expect(verifiedText({ checked: 5, removed: 0 })).toBe('검증 5항목 · 뺀 항목 0');
    expect(verifiedText(null) + verifiedText({ checked: -1, removed: 0 })).toBe('');
    expect(issueLine('{"date":"2026-12-11","error":"no_new_topic: 모두 다룸"}')?.error).toBe('no_new_topic: 모두 다룸');
    expect(issueLine('끝났습니다.')).toBeNull();
    expect(issueLine('{"date":"../x","no":1}')).toBeNull();
  });

  // On a 390px phone the issue's 16px text (enlarged further by the phone browser) and 1.75 line height read too big,
  // while 680px diagrams shrank to half. The GUI puts a phone view into every issue; the issue file stays as written.
  it('puts a phone view into the issue: smaller text and margins, tables scroll in their box, pictures full width', () => {
    render(<IssueFrame src="./api/magazine/2026-12-12" title="t" />);
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    const doc = fill(frame, '<article><h1>제목</h1><p>본문</p><table><tr><td>a</td></tr></table><figure class="diagram"><svg viewBox="0 0 680 260" width="680" height="260"></svg></figure></article>');
    fireEvent.load(frame);
    const styles = doc.querySelectorAll(`style#${PHONE_STYLE_ID}`);
    expect(styles.length).toBe(1);
    expect(styles[0].textContent).toBe(PHONE_CSS);
    fitIssueToPhone(doc);
    expect(doc.querySelectorAll(`style#${PHONE_STYLE_ID}`).length).toBe(1);
    // The rules apply only where the frame is narrow; the phone browser no longer enlarges the text.
    expect(PHONE_CSS).toMatch(/text-size-adjust:100%/);
    const phone = PHONE_CSS.slice(PHONE_CSS.indexOf('@media (max-width:640px){'));
    expect(phone).toMatch(/:root body\{font-size:15px;line-height:1\.6\}/);
    expect(phone).toMatch(/:root h1\{font-size:1\.45em/);
    expect(phone).toMatch(/:root article\{padding:16px 12px 28px\}/);
    expect(phone).toMatch(/:root table\{display:block;width:auto;max-width:100%;overflow-x:auto/);
    expect(phone).toMatch(/:root figure svg,:root figure img\{width:100%;max-width:100%;height:auto/);
    // Light and dark stay the issue's own: the phone view sets no colour but the muted hint that follows the issue.
    expect(PHONE_CSS.match(/#[0-9a-f]{3,6}\b/gi)).toEqual(['#888']);
    expect(doc.documentElement.getAttribute('data-theme')).toBe('light');
  });

  // On an iPhone a tap on a picture did nothing: the GUI listened for it on the frame's document, and WebKit runs no
  // listener on a node inside a frame that may not run scripts. The picture is now a <label> for a hidden checkbox,
  // so the browser itself switches it, with no button and no line of text under it.
  it('makes every picture its own switch: a tap shows it larger in a box that scrolls sideways, another tap puts it back', () => {
    render(<IssueFrame src="./api/magazine/2026-12-12" title="t" />);
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    const doc = fill(frame, '<figure class="diagram"><svg viewBox="0 0 680 260" width="680" height="260"><rect width="10" height="10"/></svg><figcaption>흐름</figcaption></figure>'
      + '<figure class="screenshot"><img alt="화면" src="data:image/png;base64,AA=="></figure>'
      + '<figure><svg width="100%"></svg></figure>'
      + '<figure><a href="https://example.com/"><svg width="680"></svg></a></figure><figure><p>그림 없음</p></figure>');
    let height = 900;
    Object.defineProperty(doc.documentElement, 'scrollHeight', { configurable: true, get: () => height });
    const listen = vi.spyOn(doc, 'addEventListener');
    fireEvent.load(frame);
    expect(frame.style.height).toBe('900px');
    // Nothing listens for a tap inside the frame.
    expect(listen.mock.calls.map(c => c[0]).filter(t => /click|pointer|touch/.test(t))).toEqual([]);
    const [diagram, shot, plain, linked, empty] = [...doc.querySelectorAll('figure')];
    const parts = (f: Element) => [...f.children].map(c => c.tagName.toLowerCase() + (c.className ? `.${c.className}` : ''));
    expect(parts(diagram)).toEqual([`input.${ZOOM_CLASS}`, `label.${ZOOM_HIT_CLASS}`, 'figcaption']);
    const box = diagram.querySelector('input') as HTMLInputElement;
    const hit = diagram.querySelector('label') as HTMLLabelElement;
    expect([box.type, box.id, hit.htmlFor, box.getAttribute('aria-label')]).toEqual(['checkbox', `${ZOOM_CLASS}-0`, `${ZOOM_CLASS}-0`, '그림 크게 보기']);
    expect(hit.firstElementChild?.tagName.toLowerCase()).toBe('svg');
    // The width it was drawn for; a diagram of unknown width (100%) gets none and is shown at twice the column.
    expect(hit.style.getPropertyValue('--dougle-natural')).toBe('680px');
    expect((plain.querySelector('label') as HTMLElement).style.getPropertyValue('--dougle-natural')).toBe('');
    // A tap anywhere on the picture ticks the box; another clears it.
    fireEvent.click(hit.querySelector('rect') as Element);
    expect(box.checked).toBe(true);
    fireEvent.click(hit.querySelector('svg') as Element);
    expect(box.checked).toBe(false);
    // A screenshot's width is known once it is decoded: the next fit gives it.
    const img = shot.querySelector('img') as HTMLImageElement;
    expect((shot.querySelector('label') as HTMLElement).style.getPropertyValue('--dougle-natural')).toBe('');
    Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 1512 });
    height = 1300;
    fireEvent.load(img);
    expect((shot.querySelector('label') as HTMLElement).style.getPropertyValue('--dougle-natural')).toBe('1512px');
    expect(frame.style.height).toBe('1300px');
    // A picture inside a link stays a link; a figure with no picture is left as it is; running again adds nothing.
    expect(parts(linked)).toEqual(['a']);
    expect(parts(empty)).toEqual(['p']);
    fitZoom(doc);
    fitIssueToPhone(doc);
    expect(doc.querySelectorAll(`.${ZOOM_CLASS}`).length).toBe(3);
    expect(doc.querySelectorAll(`.${ZOOM_HIT_CLASS}`).length).toBe(3);
    expect(new Set([...doc.querySelectorAll(`.${ZOOM_CLASS}`)].map(b => b.id)).size).toBe(3);
  });

  it('draws the picture by the box in CSS, larger by one and a half to three times the column, with no hint text', () => {
    expect(PHONE_CSS).toContain(`:root .${ZOOM_CLASS}{position:absolute;width:1px;height:1px;margin:0;opacity:0;pointer-events:none}`);
    expect(PHONE_CSS).toContain(`:root .${ZOOM_HIT_CLASS}{display:block;cursor:zoom-in;`);
    expect(PHONE_CSS).toContain(`:root .${ZOOM_CLASS}:checked+.${ZOOM_HIT_CLASS}{overflow-x:auto;overscroll-behavior-x:contain;cursor:zoom-out}`);
    expect(PHONE_CSS).toContain(`:root .${ZOOM_CLASS}:checked+.${ZOOM_HIT_CLASS}>svg,:root .${ZOOM_CLASS}:checked+.${ZOOM_HIT_CLASS}>img{width:clamp(150%,var(--dougle-natural,200%),300%);max-width:none}`);
    // No button-like line under a picture any more.
    expect(PHONE_CSS).not.toMatch(/::after|content:|눌러서|다시 누르면/);
  });

  it('sizes the frame from the document box, so the frame also shrinks when the text gets smaller', () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const doc = fill(frame, '<p>본문</p>');
    let box = 2400;
    doc.documentElement.getBoundingClientRect = () => ({ height: box }) as DOMRect;
    doc.body.getBoundingClientRect = () => ({ bottom: box - 20 }) as DOMRect;
    // The frame's scrollHeight never falls below the frame's height; the box does.
    Object.defineProperty(doc.documentElement, 'scrollHeight', { configurable: true, get: () => Math.max(box, 2400) });
    expect(fitFrame(frame)).toBe(2400);
    box = 1700.4;
    expect(fitFrame(frame)).toBe(1701);
    expect(frame.style.height).toBe('1701px');
    frame.remove();
  });
});
