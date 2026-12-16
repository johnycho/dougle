import { useEffect, useRef, useState } from 'react';
import { Hl, Snippet, FindBar } from '../components/Highlight';
import { ErrorBox, keepQuery, LIST_PAGE_SIZE, ListTable, Loading, Pager, RefreshIcon, SearchBox, SearchCount, tok } from '../components/ui';
import { carriedSearch, carrySearch, CURRENT_CLASS, dropCarried, FRAME_MARK_CSS, FRAME_MARK_ID, markTree, reveal, searchWords, stickyOffset } from '../lib/highlight';
import { api, message, type Err } from '../lib/api';
import {
  clearFrameHash, findIssue, fitFrame, frameError, frameHash, issueLabel, issuePath, issueSrc, fitIssueToPhone, linkFigures, prepareIssue, scrollToTarget,
  type Issue, type MagazineState, type NextIssue,
} from '../lib/magazine';
import { focusView } from '../lib/view';

const currentTheme = () => (window.dougleTheme ? window.dougleTheme.get() : 'light');

const NOT_CONNECTED: Record<string, string> = {
  magazine_not_configured: '설정 파일이 아직 없습니다.',
  magazine_config_invalid: '설정 파일의 형식이 맞지 않습니다. 아래 예와 같은 세 항목인지 확인해 주세요.',
  magazine_no_token: '키체인에 Confluence API 토큰이 없습니다.',
};

// Without the settings file or the Keychain token the magazine says so and how to connect, nothing else. The token
// is never asked for here: it goes into the Keychain from a terminal.
export function NotConnected({ state }: { state: MagazineState }) {
  return (
    <div className="panel magazine-setup">
      <h2>Confluence에 연결 안 됨</h2>
      <p>{NOT_CONNECTED[state.reason || ''] || message(state.reason || '')} Confluence에 게시된 매거진을 읽어 보여 줍니다. 한 번만 설정하면 됩니다.</p>
      <ol>
        <li>{tok(state.config)} 파일에 사이트, 매거진 부모 페이지 ID, Atlassian 계정 이메일을 적습니다.
          <pre><code>{'{"site": "https://<사이트>.atlassian.net", "parent": "<부모 페이지 ID>", "email": "<계정 이메일>"}'}</code></pre></li>
        <li>터미널에서 Atlassian API 토큰을 키체인에 넣습니다. 명령을 실행하면 토큰을 물어봅니다. 이 화면이나 대화에는 토큰을 적지 마세요.
          <pre><code>{`security add-generic-password -U -s ${state.service} -a '<계정 이메일>' -w`}</code></pre></li>
      </ol>
      <p className="hint">둘 다 마치면 이 화면을 새로 고치세요. GUI를 다시 시작하지 않아도 됩니다.</p>
    </div>
  );
}

// The next issue, between the search box and the list: a highlighted band with a small label, its title in bold and
// its one-line description. Drawn as text only (React escapes it); the server sends no HTML.
export function NextIssueBanner({ next }: { next: NextIssue }) {
  return (
    <section className="magazine-next" aria-label="다음 매거진 예정">
      <span className="magazine-next-label">다음 매거진</span>
      <p className="magazine-next-title">{next.title}</p>
      {next.description ? <p className="magazine-next-desc">{next.description}</p> : null}
    </section>
  );
}

export function PageMagazine({ q = '' }: { q?: string }) {
  const [state, setState] = useState<MagazineState | null>(null);
  const [error, setError] = useState<Err | null>(null);
  const [busy, setBusy] = useState(false);
  // The search words (in the address too) and the page of the list; the server narrows, the pages are cut here.
  // Back from an issue whose search bar changed the words, the list searches those (lib/highlight.ts).
  const [query, setQuery] = useState(() => carriedSearch('magazine', q));
  const [page, setPage] = useState(0);
  const asked = useRef(0);
  const pending = useRef<AbortController | null>(null);
  // The last whole list: an emptied search shows it at once while a fresh copy is asked for.
  const whole = useRef<MagazineState | null>(null);
  const load = async (refresh = false, words = query) => {
    const n = ++asked.current;
    pending.current?.abort();
    const control = typeof AbortController !== 'undefined' ? new AbortController() : null;
    pending.current = control;
    setBusy(true);
    const params = new URLSearchParams();
    if (refresh) params.set('refresh', '1');
    if (words) params.set('q', words);
    try {
      const data = await api<MagazineState>(`/api/magazine${params.size ? `?${params}` : ''}`, { signal: control?.signal });
      // A slower answer to earlier words never replaces the answer to the last ones.
      if (n !== asked.current) return;
      if (!words) whole.current = data;
      setState(data);
      setError(null);
    } catch (e) { if (n === asked.current && (e as Error)?.name !== 'AbortError') setError(e as Err); }
    if (n === asked.current) setBusy(false);
  };
  useEffect(() => {
    dropCarried('magazine');
    if (query !== q) keepQuery(query);
    load().then(focusView);
    return () => pending.current?.abort();
  }, []);
  const search = (words: string) => {
    setQuery(words);
    setPage(0);
    keepQuery(words);
    // Emptied: the whole list (first page) at once, no '검색 결과 없음' or marks left from the last words.
    if (!words && whole.current) setState(whole.current);
    load(false, words);
  };
  // The words the shown list was found by (none for the whole list) are the ones marked in it.
  const words = searchWords(state?.q);

  // The refresh arrow sits at the right end of the title line, so the list needs no line of its own for it.
  const refresh = <button type="button" id="magazine-refresh" className={`icon-btn refresh-btn${busy ? ' busy' : ''}`} title="새로 고침" aria-label="새로 고침"
    aria-busy={busy} disabled={busy} onClick={() => load(true)}><RefreshIcon /></button>;
  const head = (withRefresh = false) => <><div className="page-head"><h1>매거진</h1>{withRefresh ? refresh : null}</div>
    <p className="sub">RMS 기능을 실제 화면과 함께 하루 한 편씩 소개합니다.</p></>;
  if (error) return <>{head()}<ErrorBox err={error} /></>;
  if (!state) return <>{head()}<Loading /></>;
  if (!state.configured) return <>{head()}<NotConnected state={state} /></>;
  return (
    <>
      {head(true)}
      {state.error ? <div className={`notice ${state.stale ? 'warn' : 'bad'} magazine-error`}>
        {state.stale ? `Confluence에서 새 목록을 받지 못해 마지막으로 받은 목록을 보여 줍니다. ${message(state.error)}` : message(state.error)}
      </div> : null}
      <div className="panel">
        <SearchBox value={query} onSearch={search} label="매거진 검색" placeholder="제목·본문의 글자로 검색">
          <SearchCount q={query} busy={busy} total={state.issues.length} extra={state.q && state.unsearched ? `${state.unsearched}개 매거진은 본문을 검색하지 못함` : ''} />
        </SearchBox>
        {/* The announcement belongs to the whole list: hidden while words are searched. */}
        {!query && state.next ? <NextIssueBanner next={state.next} /> : null}
        {busy && query ? <Loading text="검색 중입니다…" /> : state.issues.length ? (() => {
          const pages = Math.max(1, Math.ceil(state.issues.length / LIST_PAGE_SIZE));
          const at = Math.min(page, pages - 1);
          return <>
            <ListTable className="magazine-table"><thead><tr><th data-card="time" data-label="">날짜</th><th data-card="main">제목</th></tr></thead>
              <tbody>{state.issues.slice(at * LIST_PAGE_SIZE, (at + 1) * LIST_PAGE_SIZE).map(i => (
                <tr key={i.id}><td className="nowrap">{i.date || ''}</td>
                  <td className="msg"><a href={issuePath(i, words.length ? query : '')}><Hl text={i.title || i.id} words={words} /></a><Snippet text={i.snippet} words={words} /></td></tr>
              ))}</tbody></ListTable>
            <Pager page={at} pages={pages} onPage={n => { setPage(n); window.scrollTo(0, 0); }} />
          </>;
        })() : <p className="empty">{state.error && !state.stale ? '목록을 받지 못했습니다.' : query ? `"${query}"에 맞는 매거진이 없습니다.` : '아직 게시된 매거진이 없습니다.'}</p>}      </div>
    </>
  );
}

// An issue page in a sandboxed frame at its own address: no script runs in it (no allow-scripts, and the server's
// policy blocks every request); same-origin only so the GUI can size the frame, match its theme, open web links in
// a new tab and follow its in-page links ("#s3") on the GUI page, since the frame itself never scrolls.
// With search words (`q`), every match in the issue's text is marked (<mark> put into its text nodes; headings,
// tables and links included, its SVG drawings, styles and attributes never) before the frame is shown, so the marks
// do not flash in, and before its height is taken; `onMarks` hears how many; the match `index` is the current one,
// scrolled to below the sticky bars (the first one when the words change).
export function IssueFrame({ src, title, onError, q = '', index = 0, onMarks }: {
  src: string; title: string; onError?: (code: string) => void; q?: string; index?: number; onMarks?: (count: number) => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const failed = useRef(onError);
  failed.current = onError;
  // Until the issue has loaded and taken the GUI's theme, the phone style and its height, the frame stays invisible
  // and a loading notice the height of the screen shows instead: a browser draws an issue while it still arrives,
  // in its own theme (dark on a phone set to dark) and at its desktop text size, in a small box.
  const [shown, setShown] = useState(false);
  const find = useRef({ q, index, onMarks, marks: [] as HTMLElement[], markedFor: null as null | string });
  find.current.q = q;
  find.current.index = index;
  find.current.onMarks = onMarks;
  const markIssue = (doc: Document) => {
    const f = find.current;
    if (!doc.getElementById(FRAME_MARK_ID)) {
      const style = doc.createElement('style');
      style.id = FRAME_MARK_ID;
      style.textContent = FRAME_MARK_CSS;
      (doc.head || doc.documentElement).appendChild(style);
    }
    f.marks = doc.body ? markTree(doc.body, searchWords(f.q)) : [];
    f.markedFor = f.q;
    f.marks.forEach((m, i) => m.classList.toggle(CURRENT_CLASS, i === f.index));
    f.onMarks?.(f.marks.length);
  };
  const showMark = () => {
    const f = find.current;
    const frame = ref.current;
    f.marks.forEach((m, i) => m.classList.toggle(CURRENT_CLASS, i === f.index));
    const mark = f.marks[f.index];
    if (frame && mark) reveal(mark, stickyOffset(), frame.getBoundingClientRect().top);
  };
  // New words: marked again, the frame's height taken again, the first match shown.
  useEffect(() => {
    const frame = ref.current;
    const doc = frame?.contentDocument;
    if (!shown || !frame || !doc || find.current.markedFor === q) return;
    markIssue(doc);
    fitFrame(frame);
    showMark();
  }, [q, shown]);
  useEffect(() => { if (shown) showMark(); }, [index]);
  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    setShown(false);
    let observer: ResizeObserver | null = null;
    let seen = '';
    let loaded = false;
    // The frame follows its content's height (an image decoded, a turned phone, a resized window), so the GUI page is
    // the only thing that scrolls (the issue's root does not scroll, see PHONE_CSS).
    const fit = () => { if (loaded) fitFrame(frame); };
    const theme = () => { if (frame.contentDocument) prepareIssue(frame.contentDocument, currentTheme()); };
    // A link inside the frame changes its fragment. Events of a frame without scripts may not reach the GUI, so the
    // fragment is also read on a short timer (a string comparison). The same timer measures the issue again, in case
    // a size change reached neither the image listeners nor the ResizeObserver (one measurement, no change when equal).
    const follow = () => {
      fit();
      const hash = frameHash(frame);
      if (hash === seen) return;
      seen = hash;
      if (hash && scrollToTarget(frame, hash)) {
        clearFrameHash(frame);
        seen = '';
      }
    };
    const timer = window.setInterval(follow, 250);
    const onLoad = () => {
      const doc = frame.contentDocument;
      if (!doc) return;
      const code = frameError(doc);
      if (code) { failed.current?.(code); return; }
      loaded = true;
      prepareIssue(doc, currentTheme());
      fitIssueToPhone(doc);
      // A tap on a picture opens it alone in a new tab (its page's address follows the issue's, token included).
      linkFigures(doc, frame.src);
      // The search words are marked while the loading notice still shows, and the height is taken after them.
      markIssue(doc);
      fit();
      setShown(true);
      if (find.current.marks.length) window.requestAnimationFrame(showMark);
      // Screenshots (data: images) can be large and decode after the load; each one resizes the frame when ready.
      // WebKit runs no listener on a node inside the frame; there the ResizeObserver below sees the new size.
      doc.querySelectorAll('img').forEach(img => img.addEventListener('load', fit));
      try { frame.contentWindow?.addEventListener('hashchange', follow); } catch (_) { /* the timer still follows */ }
      observer?.disconnect();
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(fit);
        observer.observe(doc.documentElement);
        if (doc.body) observer.observe(doc.body);
      }
    };
    frame.addEventListener('load', onLoad);
    window.addEventListener('resize', fit);
    // The GUI's theme button and the system setting both repaint the issue.
    const themeWatch = new MutationObserver(theme);
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    if (window.dougleTheme) window.dougleTheme.onSystemChange(() => { if (frame.isConnected) theme(); });
    return () => {
      frame.removeEventListener('load', onLoad);
      window.removeEventListener('resize', fit);
      window.clearInterval(timer);
      themeWatch.disconnect();
      observer?.disconnect();
    };
  }, [src]);
  return (
    <div className={`magazine-stage${shown ? ' shown' : ''}`} aria-busy={!shown}>
      {shown ? null : <div className="magazine-loading"><Loading text="매거진을 불러오는 중입니다…" /></div>}
      <iframe ref={ref} className="magazine-frame" title={title} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" src={src} />
    </div>
  );
}

// `route` is the address part after #/magazine/: a Confluence page id, or an address from before (a date and a topic),
// which opens the issue of that date; the address is then set to the issue's own without a new history entry.
// `q` is the list's search: it fills the search bar above the issue and its words are marked in it. Words changed
// there go into the address and become the list's search when the user goes back (the back link carries them too).
export function PageIssue({ route, q = '' }: { route: string; q?: string }) {
  const [state, setState] = useState<MagazineState | null>(null);
  const [issue, setIssue] = useState<Issue | null>(null);
  const [error, setError] = useState<Err | null>(null);
  const [find, setFind] = useState(q);
  const [index, setIndex] = useState(0);
  const [count, setCount] = useState(0);
  const findRef = useRef(find);
  findRef.current = find;
  const changeFind = (next: string) => {
    setFind(next);
    setIndex(0);
    if (!next) setCount(0);
    if (issue) history.replaceState(history.state, '', issuePath(issue, next));
    carrySearch('magazine', q, next);
  };
  const move = (step: number) => { if (count) setIndex(i => (i + step + count) % count); };
  useEffect(() => {
    let live = true;
    setIssue(null);
    setError(null);
    // The list says whether the issue exists, so a missing one is an error here instead of a page in the frame.
    api<MagazineState>('/api/magazine').then(data => {
      if (!live) return;
      setState(data);
      if (!data.configured) return;
      const found = findIssue(data.issues, route);
      if (!found) { setError(data.error || 'magazine_not_found'); return; }
      setIssue(found);
      const path = issuePath(found, findRef.current);
      if (location.hash !== path) history.replaceState(history.state, '', path);
      focusView();
    }, e => { if (live) setError(e as Err); });
    return () => { live = false; };
  }, [route]);
  const back = <p className="sub"><a href={`#/magazine${find ? `?q=${encodeURIComponent(find)}` : ''}`}>← 매거진</a></p>;
  if (error) return <>{back}<ErrorBox err={error} /></>;
  if (state && !state.configured) return <>{back}<NotConnected state={state} /></>;
  if (!issue || !state) return <>{back}<Loading /></>;
  return (
    <>
      {back}
      {state.error ? <div className="notice warn magazine-error">{`Confluence에 연결하지 못해 마지막으로 받은 내용을 보여 줍니다. ${message(state.error)}`}</div> : null}
      {issueLabel(issue) ? <p className="hint magazine-meta">{issueLabel(issue)}</p> : null}
      <FindBar value={find} onChange={changeFind} count={find ? count : 0} index={index} onMove={move} label="이 매거진에서 찾기" />
      <IssueFrame src={issueSrc(issue.id)} title={issue.title || `매거진 ${issue.id}`} onError={setError} q={find} index={index} onMarks={setCount} />
    </>
  );
}
