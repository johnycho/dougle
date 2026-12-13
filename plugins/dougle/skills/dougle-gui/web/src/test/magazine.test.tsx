import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { figureUrl, findIssue, FIGURE_LINK_CLASS, fitFrame, frameEdges, fitIssueToPhone, frameError, issueLabel, linkFigures, PHONE_CSS, PHONE_STYLE_ID, isDate, issuePath, issueSrc, prepareIssue, type Issue, type MagazineState } from '../lib/magazine';
import { KIND_LABEL } from '../lib/labels';
import { parseRoute } from '../lib/router';
import { IssueFrame, PageIssue, PageMagazine } from '../pages/Magazine';
import { stubFetch } from './fetchStub';
import css from '../app.css?raw';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); location.hash = ''; });
beforeEach(() => { location.hash = '#/magazine'; });

const ISSUES: Issue[] = [
  { id: '6201', no: 2, date: '2026-12-12', title: '입고 CAPA 예약: 미리 확보', version: 4, created: '2026-12-12T09:10:00.000Z', updated: '', url: 'https://example.atlassian.net/wiki/spaces/S/pages/6201/x' },
  { id: '6200', no: 1, date: '2026-12-11', title: '재고실사: 장부 수량과 실제 수량', version: 1, created: '2026-12-11T09:10:00.000Z', updated: '', url: 'https://example.atlassian.net/wiki/spaces/S/pages/6200/x' },
  { id: '6199', no: null, date: null, title: '회의록', version: 1, created: '', updated: '', url: '' },
];
const state = (extra: Partial<MagazineState> = {}): MagazineState => ({
  configured: true, reason: null, issues: ISSUES, error: null, stale: false, parent: 'https://example.atlassian.net/wiki/pages/viewpage.action?pageId=6000',
  service: 'dougle-gui-confluence', config: '/Users/me/.dougle-gui/magazine.json', ...extra,
});
const offline = (reason: string) => state({ configured: false, reason, issues: [], parent: undefined });
// jsdom does not load a frame's address: the test writes the issue into the frame's document itself.
function fill(frame: HTMLIFrameElement, body: string): Document {
  const doc = frame.contentDocument as Document;
  if (!doc.documentElement) doc.appendChild(doc.createElement('html'));
  if (!doc.body) doc.documentElement.appendChild(doc.createElement('body'));
  doc.body.innerHTML = body;
  return doc;
}
const frameShown = () => waitFor(() => { const f = document.querySelector('iframe.magazine-frame'); if (!f) throw new Error('no frame'); return f as HTMLIFrameElement; });

// The magazine is written by an outside automation and published on Confluence; the GUI only reads it.
describe('매거진 목록 (Confluence)', () => {
  it('lists the published issues as cards, newest first, and links each to its page', async () => {
    stubFetch({ '/api/magazine': state() });
    render(<PageMagazine />);
    await screen.findByText('재고실사: 장부 수량과 실제 수량');
    expect(document.querySelector('.sub')?.textContent).toBe('RMS 기능을 실제 화면과 함께 하루 한 편씩 소개합니다.');
    // Only the date and the title: no issue number, no link to Confluence.
    expect([...document.querySelectorAll('.magazine-table thead th')].map(th => th.textContent)).toEqual(['날짜', '제목']);
    const rows = [...document.querySelectorAll('.magazine-table tbody tr')];
    expect(rows.map(r => r.querySelector('a')?.getAttribute('href'))).toEqual(['#/magazine/6201', '#/magazine/6200', '#/magazine/6199']);
    expect(rows.map(r => [...r.children].map(c => c.textContent))).toEqual([
      ['2026-12-12', '입고 CAPA 예약: 미리 확보'], ['2026-12-11', '재고실사: 장부 수량과 실제 수량'], ['', '회의록']]);
    const cells = [...rows[0].children] as HTMLElement[];
    expect(cells.map(c => [c.dataset.card ?? null, c.dataset.label])).toEqual([['time', ''], ['main', '제목']]);
    expect(document.body.textContent).not.toMatch(/\d+\s*호|Confluence에서 보기/);
    // An issue page shows its date alone, with or without a number (headers no longer carry one).
    expect(issueLabel(ISSUES[0])).toBe('2026-12-12');
    expect(issueLabel({ ...ISSUES[0], no: null })).toBe('2026-12-12');
    expect(document.querySelectorAll('a[target="_blank"]').length).toBe(0);
    // Nothing is made here any more: no button that starts an issue, no drafts.
    expect(screen.queryByRole('button', { name: '오늘 호 만들기' })).toBeNull();
    expect(document.querySelector('.magazine-drafts')).toBeNull();
  });

  it('asks the server again at once with the 새로 고침 arrow, which spins and waits while the list loads', async () => {
    let answer: () => void = () => {};
    const slow = new Promise<void>(resolve => { answer = resolve; });
    // The refreshed list arrives only when the test says so.
    const calls = stubFetch({ '/api/magazine': (_: unknown, url: string) => (url.includes('refresh=1') ? slow.then(() => state()) : state()) });
    render(<PageMagazine />);
    const button = await screen.findByRole('button', { name: '새로 고침' }) as HTMLButtonElement;
    expect(button.title).toBe('새로 고침');
    expect(button.textContent).toBe('');
    const svg = button.querySelector('svg') as SVGElement;
    expect([svg.getAttribute('viewBox'), svg.getAttribute('stroke'), svg.getAttribute('stroke-width'), svg.getAttribute('aria-hidden')]).toEqual(['0 0 24 24', 'currentColor', '2', 'true']);
    expect([...svg.querySelectorAll('path')].map(p => p.getAttribute('d'))).toEqual(['M21 12a9 9 0 1 1-2.64-6.36', 'M21 3v6h-6']);
    expect([button.disabled, button.classList.contains('busy')]).toEqual([false, false]);
    await act(async () => { fireEvent.click(button); });
    expect([button.disabled, button.classList.contains('busy'), button.getAttribute('aria-busy')]).toEqual([true, true, 'true']);
    await act(async () => { answer(); await slow; });
    await waitFor(() => expect(button.disabled).toBe(false));
    expect(button.classList.contains('busy')).toBe(false);
    expect(calls.map(c => c.url)).toEqual(['/api/magazine', '/api/magazine?refresh=1']);
  });

  it('puts the arrow, an ordinary icon button, at the right end of the title line instead of a line of its own', async () => {
    stubFetch({ '/api/magazine': state() });
    render(<PageMagazine />);
    const button = await screen.findByRole('button', { name: '새로 고침' });
    expect(button.className).toBe('icon-btn refresh-btn');
    const head = button.parentElement as HTMLElement;
    expect([head.className, head.firstElementChild?.tagName, head.lastElementChild]).toEqual(['page-head', 'H1', button]);
    // The list's card starts with its search field and then the list: no line for the arrow.
    expect([...(document.querySelector('.panel')?.children || [])].slice(0, 2).map(el => el.className)).toEqual(['search-bar', 'table-scroll']);
    expect(document.querySelector('.magazine-tools')).toBeNull();
    // Only the arrow turns, half a turn when pressed; the button's box stays still.
    const rule = (selector: string) => css.split('\n').find(line => line.startsWith(`${selector} {`)) ?? '';
    expect(rule('button.refresh-btn:active:not(:disabled) svg')).toContain('transform: rotate(-180deg);');
    expect(rule('button.refresh-btn:active')).toBe('');
    expect(rule('button.refresh-btn.busy svg')).toContain('animation: refresh-spin');
    expect(css).toContain('@media (prefers-reduced-motion: reduce) { button.refresh-btn.busy svg { animation: none; } }');
    expect(rule('.page-head')).toContain('justify-content: space-between;');
  });

  it('says so when nothing is published yet, and shows the last list with a notice when Confluence fails', async () => {
    stubFetch({ '/api/magazine': state({ issues: [] }) });
    render(<PageMagazine />);
    expect(await screen.findByText('아직 게시된 매거진이 없습니다.')).toBeTruthy();
    cleanup();
    stubFetch({ '/api/magazine': state({ error: 'confluence_unreachable', stale: true }) });
    render(<PageMagazine />);
    await screen.findByText('재고실사: 장부 수량과 실제 수량');
    expect(document.querySelector('.magazine-error.warn')?.textContent).toMatch(/^Confluence에서 새 목록을 받지 못해 마지막으로 받은 목록을 보여 줍니다\. Confluence에 연결하지 못했습니다/);
    cleanup();
    stubFetch({ '/api/magazine': state({ issues: [], error: 'confluence_auth_failed' }) });
    render(<PageMagazine />);
    expect(await screen.findByText('목록을 받지 못했습니다.')).toBeTruthy();
    expect(document.querySelector('.magazine-error.bad')?.textContent).toMatch(/인증에 실패했습니다/);
  });

  it('says it is not connected and how to connect, without ever asking for the token', async () => {
    for (const [reason, line] of [['magazine_not_configured', '설정 파일이 아직 없습니다.'], ['magazine_config_invalid', '형식이 맞지 않습니다'],
      ['magazine_no_token', '키체인에 Confluence API 토큰이 없습니다.']]) {
      stubFetch({ '/api/magazine': offline(reason) });
      render(<PageMagazine />);
      const panel = await waitFor(() => { const p = document.querySelector('.magazine-setup'); if (!p) throw new Error('no panel'); return p; });
      expect(panel.querySelector('h2')?.textContent).toBe('Confluence에 연결 안 됨');
      expect(panel.textContent).toContain(line);
      expect(panel.textContent).toContain('/Users/me/.dougle-gui/magazine.json');
      expect([...panel.querySelectorAll('code')].map(c => c.textContent)).toEqual([
        '{"site": "https://<사이트>.atlassian.net", "parent": "<부모 페이지 ID>", "email": "<계정 이메일>"}',
        "security add-generic-password -U -s dougle-gui-confluence -a '<계정 이메일>' -w"]);
      // No field takes the token (or anything): it goes into the Keychain from a terminal.
      expect(document.querySelectorAll('input, textarea').length).toBe(0);
      expect(document.querySelector('.magazine-table')).toBeNull();
      cleanup();
    }
  });

  it('keeps the old magazine runs in the history under their name', () => {
    expect(KIND_LABEL.magazine).toBe('매거진');
  });
});

describe('매거진 보기 (Confluence)', () => {
  it('routes #/magazine/<page id> under the 매거진 menu', () => {
    expect(parseRoute('#/magazine/6200')).toMatchObject({ parts: ['magazine', '6200'], section: 'magazine' });
    expect(isDate('2026-12-11') && !isDate('2026-02-30') && !isDate('../x') && !isDate('2026-1-1')).toBe(true);
    expect(issuePath(ISSUES[0])).toBe('#/magazine/6201');
    // An address from before, with a date and a topic, finds the issue of that date.
    expect([findIssue(ISSUES, '6200')?.id, findIssue(ISSUES, '2026-12-11')?.id, findIssue(ISSUES, '2026-12-11_%EC%9E%AC%EA%B3%A0')?.id,
      findIssue(ISSUES, '9999'), findIssue(ISSUES, '../x')]).toEqual(['6200', '6200', '6200', undefined, undefined]);
  });

  it("shows the issue's attached HTML in a sandboxed frame from its own address, under its date only", async () => {
    const calls = stubFetch({ '/api/magazine': state() });
    location.hash = '#/magazine/6200';
    render(<PageIssue route="6200" />);
    const frame = await frameShown();
    expect(frame.getAttribute('sandbox')?.split(' ').sort()).toEqual(['allow-popups', 'allow-popups-to-escape-sandbox', 'allow-same-origin']);
    expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts');
    expect(frame.getAttribute('src')).toBe('./api/magazine/6200');
    expect(frame.hasAttribute('srcdoc')).toBe(false);
    expect(frame.getAttribute('title')).toBe('재고실사: 장부 수량과 실제 수량');
    const meta = document.querySelector('.magazine-meta') as HTMLElement;
    expect(meta.textContent).toBe('2026-12-11');
    expect(meta.querySelector('a')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\d+\s*호|Confluence에서 보기/);
    expect(location.hash).toBe('#/magazine/6200');
    // The page itself is fetched once, by the frame; the GUI only reads the list.
    expect(calls.map(c => c.url)).toEqual(['/api/magazine']);
  });

  it('opens an old address at the issue of its date and sets the new address', async () => {
    location.hash = '#/magazine/2026-12-11_%EC%9E%AC%EA%B3%A0%EC%8B%A4%EC%82%AC';
    stubFetch({ '/api/magazine': state() });
    render(<PageIssue route="2026-12-11_재고실사" />);
    expect((await frameShown()).getAttribute('src')).toBe('./api/magazine/6200');
    expect(location.hash).toBe('#/magazine/6200');
  });

  it('puts the access token in the frame address, since a frame sends no header', () => {
    sessionStorage.setItem('dougle-gui-token', 'tok_123');
    try { expect(issueSrc('6200')).toBe('./api/magazine/6200?token=tok_123'); }
    finally { sessionStorage.removeItem('dougle-gui-token'); }
    expect(issueSrc('6200')).toBe('./api/magazine/6200');
  });

  it('shows a missing issue as an error, the not-connected guide without settings, and a notice with the last copy', async () => {
    stubFetch({ '/api/magazine': state() });
    render(<PageIssue route="9999" />);
    expect(await screen.findByText(/이 매거진을 Confluence 목록에서 찾지 못했습니다/)).toBeTruthy();
    expect(document.querySelector('iframe')).toBeNull();
    cleanup();
    stubFetch({ '/api/magazine': offline('magazine_no_token') });
    render(<PageIssue route="6200" />);
    expect(await screen.findByText('Confluence에 연결 안 됨')).toBeTruthy();
    expect(document.querySelector('iframe')).toBeNull();
    cleanup();
    stubFetch({ '/api/magazine': state({ error: 'confluence_unreachable', stale: true }) });
    render(<PageIssue route="6200" />);
    await frameShown();
    expect(document.querySelector('.magazine-error')?.textContent).toMatch(/^Confluence에 연결하지 못해 마지막으로 받은 내용을 보여 줍니다/);
  });

  it('shows an error answer that reaches the frame instead of the page', async () => {
    const json = (text: string) => ({ contentType: 'application/json', body: { textContent: text } }) as unknown as Document;
    expect(frameError(json('{"error":"invalid_token"}'))).toBe('invalid_token');
    expect(frameError(json('oops'))).toBe('magazine_not_found');
    expect(frameError(document.implementation.createHTMLDocument('x'))).toBeNull();
    const onError = vi.fn();
    render(<IssueFrame src="./api/magazine/6200" title="t" onError={onError} />);
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    Object.defineProperty(frame, 'contentDocument', { configurable: true, get: () => json('{"error":"magazine_not_found"}') });
    fireEvent.load(frame);
    expect(onError).toHaveBeenCalledWith('magazine_not_found');
  });

  it('keeps the frame invisible behind a loading notice until the issue has loaded and been fitted, then fades it in', () => {
    render(<IssueFrame src="./api/magazine/6200" title="t" />);
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    const stage = frame.parentElement as HTMLElement;
    // While it arrives a browser draws the issue in its own theme and text size in a small box: none of it shows.
    expect([stage.className, stage.getAttribute('aria-busy')]).toEqual(['magazine-stage', 'true']);
    expect(stage.querySelector('.magazine-loading')?.textContent).toContain('매거진을 불러오는 중입니다…');
    fill(frame, '<article><h1>재고실사</h1><p>본문</p></article>');
    act(() => { fireEvent.load(frame); });
    expect([stage.className, stage.getAttribute('aria-busy'), stage.querySelector('.magazine-loading')]).toEqual(['magazine-stage shown', 'false', null]);
    expect((frame.contentDocument as Document).documentElement.getAttribute('data-theme')).toBe('light');
    const rule = (selector: string) => css.split('\n').find(line => line.startsWith(`${selector} {`)) ?? '';
    expect(rule('.magazine-stage .magazine-frame')).toContain('opacity: 0; pointer-events: none; transition: opacity .2s ease;');
    expect(rule('.magazine-stage.shown .magazine-frame')).toContain('opacity: 1;');
    expect(rule('.magazine-stage:not(.shown)')).toContain('min-height: 60vh;');
    expect(rule('.magazine-frame')).toContain('background: var(--panel);');
  });

  it('follows an in-page link on the GUI page, again when the same link is followed twice', async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    render(<IssueFrame src="./api/magazine/6200" title="t" />);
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
    render(<IssueFrame src="./api/magazine/6200" title="t" />);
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

  it('measures the issue again on its timer when a size change reaches no listener, and not before it has loaded', async () => {
    render(<IssueFrame src="./api/magazine/6200" title="t" />);
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    const doc = fill(frame, '<article><p>본문</p></article>');
    let height = 900;
    Object.defineProperty(doc.documentElement, 'scrollHeight', { configurable: true, get: () => height });
    // The blank page before the issue arrives is not measured.
    await new Promise(r => setTimeout(r, 300));
    expect(frame.style.height).toBe('');
    fireEvent.load(frame);
    expect(frame.style.height).toBe('900px');
    // WebKit runs no listener inside the frame: the size changes silently and the timer catches it.
    height = 1450;
    await waitFor(() => expect(frame.style.height).toBe('1450px'), { timeout: 1000 });
  });

  // On a 390px phone the issue's 16px text (enlarged further by the phone browser) and 1.75 line height read too big,
  // while 680px diagrams shrank to half. The GUI puts a phone view into every issue; the issue file stays as written.
  it('puts a phone view into the issue: smaller text and margins, tables scroll in their box, pictures full width', () => {
    render(<IssueFrame src="./api/magazine/6201" title="t" />);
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
    // Light and dark stay the issue's own: the phone view sets no colour.
    expect(PHONE_CSS.match(/#[0-9a-f]{3,6}\b/gi)).toBeNull();
    expect(doc.documentElement.getAttribute('data-theme')).toBe('light');
  });

  // On an iPhone a tap on a picture did nothing (WebKit runs no listener the GUI adds inside a frame that may not run
  // scripts), and making it larger in place was less natural than opening it. A tap now opens the picture alone in a
  // new tab through an ordinary link, with no button and no line of text under it.
  it('makes every picture a link that opens it alone in a new tab, at the address of its page', () => {
    render(<IssueFrame src="./api/magazine/6201?token=abc" title="t" />);
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    const doc = fill(frame, '<figure class="diagram"><svg viewBox="0 0 680 260" width="680" height="260"><rect width="10" height="10"/></svg><figcaption>흐름</figcaption></figure>'
      + '<figure><p>그림 없음</p></figure>'
      + '<figure class="screenshot"><img alt="화면" src="data:image/png;base64,AA=="></figure>'
      + '<figure><a href="https://example.com/"><svg width="680"></svg></a></figure>');
    const listen = vi.spyOn(doc, 'addEventListener');
    fireEvent.load(frame);
    // Nothing listens for a tap inside the frame.
    expect(listen.mock.calls.map(c => c[0]).filter(t => /click|pointer|touch/.test(t))).toEqual([]);
    const [diagram, empty, shot, linked] = [...doc.querySelectorAll('figure')];
    const parts = (f: Element) => [...f.children].map(c => c.tagName.toLowerCase() + (c.className ? `.${c.className}` : ''));
    expect(parts(diagram)).toEqual([`a.${FIGURE_LINK_CLASS}`, 'figcaption']);
    const link = diagram.querySelector('a') as HTMLAnchorElement;
    // The figure's number counts every <figure> from 0, as the server does; the token and the GUI's path go along.
    expect([link.href, link.target, link.rel, link.getAttribute('aria-label')])
      .toEqual([`${location.origin}/api/magazine/6201/figure/0?token=abc`, '_blank', 'noopener noreferrer', '그림 1 새 탭에서 크게 보기']);
    expect(link.firstElementChild?.tagName.toLowerCase()).toBe('svg');
    expect((shot.querySelector('a') as HTMLAnchorElement).href).toBe(`${location.origin}/api/magazine/6201/figure/2?token=abc`);
    // A figure with no picture, and a picture already inside a link, stay as they are; running again adds nothing.
    expect(parts(empty)).toEqual(['p']);
    expect(parts(linked)).toEqual(['a']);
    expect((linked.querySelector('a') as HTMLAnchorElement).href).toBe('https://example.com/');
    linkFigures(doc, frame.src);
    fitIssueToPhone(doc);
    expect(doc.querySelectorAll(`a.${FIGURE_LINK_CLASS}`).length).toBe(2);
    // The theme button runs prepareIssue again: the links keep their address.
    prepareIssue(doc, 'dark');
    expect(link.getAttribute('href')).toBe(`${location.origin}/api/magazine/6201/figure/0?token=abc`);
    // A GUI served under a path prefix keeps it.
    expect(figureUrl('https://pc.tailnet.ts.net/dougle/api/magazine/6200', 3)).toBe('https://pc.tailnet.ts.net/dougle/api/magazine/6200/figure/3');
    expect(figureUrl('http://127.0.0.1:8765/api/magazine/6200?token=t#s3', 0)).toBe('http://127.0.0.1:8765/api/magazine/6200/figure/0?token=t');
  });

  it('shows a picture link as the picture itself: no underline, no button, no hint text, and no checkbox from before', () => {
    expect(PHONE_CSS).toContain(`:root a.${FIGURE_LINK_CLASS}{display:block;cursor:zoom-in;text-decoration:none;color:inherit}`);
    expect(PHONE_CSS).not.toMatch(/::after|content:|눌러서|다시 누르면|:checked|dougle-zoom/);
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

  it('adds the frame border to its height, so the issue never has a pixel to scroll inside the frame', () => {
    // The GUI sizes every box with its border (box-sizing: border-box) and the frame has a 1px border: before, the
    // frame was the issue's height, the issue got 2px less and those 2px took the first wheel turn or swipe.
    const style = document.createElement('style');
    style.textContent = '.edged{box-sizing:border-box;border:1px solid;padding:0}';
    document.head.appendChild(style);
    const frame = document.createElement('iframe');
    frame.className = 'edged';
    document.body.appendChild(frame);
    const doc = fill(frame, '<p>본문</p>');
    doc.documentElement.getBoundingClientRect = () => ({ height: 2400.2 }) as DOMRect;
    doc.body.getBoundingClientRect = () => ({ bottom: 2380 }) as DOMRect;
    expect(frameEdges(frame)).toBe(2);
    expect(fitFrame(frame)).toBe(2403);
    expect(frame.style.height).toBe('2403px');
    // A frame sized without its border (content-box) adds nothing.
    frame.style.boxSizing = 'content-box';
    expect(frameEdges(frame)).toBe(0);
    expect(fitFrame(frame)).toBe(2401);
    frame.remove();
    style.remove();
  });

  it('keeps the issue page itself from scrolling inside the frame, at every width', () => {
    const root = PHONE_CSS.split('@media')[0];
    expect(root).toMatch(/:root\{[^}]*overflow:hidden/);
    // Wide tables and code still scroll sideways in their own box on a phone.
    expect(PHONE_CSS).toContain(':root table{display:block;width:auto;max-width:100%;overflow-x:auto');
    expect(PHONE_CSS).toContain(':root pre{font-size:.85em;overflow-x:auto}');
  });
});
