import { useEffect, useRef, useState } from 'react';
import { ErrorBox, keepQuery, LIST_PAGE_SIZE, ListTable, Loading, Pager, RefreshIcon, SearchBox, tok } from '../components/ui';
import { api, message, type Err } from '../lib/api';
import {
  clearFrameHash, findIssue, fitFrame, frameError, frameHash, issueLabel, issuePath, issueSrc, fitIssueToPhone, linkFigures, prepareIssue, scrollToTarget,
  type Issue, type MagazineState,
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
      <p>{NOT_CONNECTED[state.reason || ''] || message(state.reason || '')} 매거진은 Confluence에 게시된 호를 읽어 보여 줍니다. 한 번만 설정하면 됩니다.</p>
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

export function PageMagazine({ q = '' }: { q?: string }) {
  const [state, setState] = useState<MagazineState | null>(null);
  const [error, setError] = useState<Err | null>(null);
  const [busy, setBusy] = useState(false);
  // The search words (in the address too) and the page of the list; the server narrows, the pages are cut here.
  const [query, setQuery] = useState(q);
  const [page, setPage] = useState(0);
  const asked = useRef(0);
  const load = async (refresh = false, words = query) => {
    const n = ++asked.current;
    setBusy(true);
    const params = new URLSearchParams();
    if (refresh) params.set('refresh', '1');
    if (words) params.set('q', words);
    try {
      const data = await api<MagazineState>(`/api/magazine${params.size ? `?${params}` : ''}`);
      // A slower answer to earlier words never replaces the answer to the last ones.
      if (n !== asked.current) return;
      setState(data);
      setError(null);
    } catch (e) { if (n === asked.current) setError(e as Err); }
    if (n === asked.current) setBusy(false);
  };
  useEffect(() => { load().then(focusView); }, []);
  const search = (words: string) => { setQuery(words); setPage(0); keepQuery(words); load(false, words); };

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
        <SearchBox value={query} onSearch={search} label="매거진 검색" placeholder="제목·본문의 글자로 검색" />
        {busy && query ? <Loading text="검색 중입니다…" /> : state.issues.length ? (() => {
          const pages = Math.max(1, Math.ceil(state.issues.length / LIST_PAGE_SIZE));
          const at = Math.min(page, pages - 1);
          return <>
            <ListTable className="magazine-table"><thead><tr><th data-card="time" data-label="">날짜</th><th data-card="main">제목</th></tr></thead>
              <tbody>{state.issues.slice(at * LIST_PAGE_SIZE, (at + 1) * LIST_PAGE_SIZE).map(i => (
                <tr key={i.id}><td className="nowrap">{i.date || ''}</td>
                  <td className="msg"><a href={issuePath(i)}>{tok(i.title || i.id)}</a></td></tr>
              ))}</tbody></ListTable>
            <Pager page={at} pages={pages} onPage={n => { setPage(n); window.scrollTo(0, 0); }} />
          </>;
        })() : <p className="empty">{state.error && !state.stale ? '목록을 받지 못했습니다.' : query ? `"${query}"에 맞는 호가 없습니다.` : '아직 게시된 호가 없습니다.'}</p>}
        {query && state.unsearched ? <p className="hint">{`본문을 읽지 못한 호 ${state.unsearched}개는 제목으로만 찾았습니다.`}</p> : null}
      </div>
    </>
  );
}

// An issue page in a sandboxed frame at its own address: no script runs in it (no allow-scripts, and the server's
// policy blocks every request); same-origin only so the GUI can size the frame, match its theme, open web links in
// a new tab and follow its in-page links ("#s3") on the GUI page, since the frame itself never scrolls.
export function IssueFrame({ src, title, onError }: { src: string; title: string; onError?: (code: string) => void }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const failed = useRef(onError);
  failed.current = onError;
  // Until the issue has loaded and taken the GUI's theme, the phone style and its height, the frame stays invisible
  // and a loading notice the height of the screen shows instead: a browser draws an issue while it still arrives,
  // in its own theme (dark on a phone set to dark) and at its desktop text size, in a small box.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    setShown(false);
    let observer: ResizeObserver | null = null;
    let seen = '';
    // The frame follows its content's height (an image decoded, a turned phone, a resized window).
    const fit = () => { fitFrame(frame); };
    const theme = () => { if (frame.contentDocument) prepareIssue(frame.contentDocument, currentTheme()); };
    // A link inside the frame changes its fragment. Events of a frame without scripts may not reach the GUI, so the
    // fragment is also read on a short timer (a string comparison).
    const follow = () => {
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
      prepareIssue(doc, currentTheme());
      fitIssueToPhone(doc);
      // A tap on a picture opens it alone in a new tab (its page's address follows the issue's, token included).
      linkFigures(doc, frame.src);
      fit();
      setShown(true);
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
      {shown ? null : <div className="magazine-loading"><Loading text="호를 불러오는 중입니다…" /></div>}
      <iframe ref={ref} className="magazine-frame" title={title} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" src={src} />
    </div>
  );
}

// `route` is the address part after #/magazine/: a Confluence page id, or an address from before (a date and a topic),
// which opens the issue of that date; the address is then set to the issue's own without a new history entry.
export function PageIssue({ route }: { route: string }) {
  const [state, setState] = useState<MagazineState | null>(null);
  const [issue, setIssue] = useState<Issue | null>(null);
  const [error, setError] = useState<Err | null>(null);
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
      const path = issuePath(found);
      if (location.hash !== path) history.replaceState(history.state, '', path);
      focusView();
    }, e => { if (live) setError(e as Err); });
    return () => { live = false; };
  }, [route]);
  const back = <p className="sub"><a href="#/magazine">← 매거진</a></p>;
  if (error) return <>{back}<ErrorBox err={error} /></>;
  if (state && !state.configured) return <>{back}<NotConnected state={state} /></>;
  if (!issue || !state) return <>{back}<Loading /></>;
  return (
    <>
      {back}
      {state.error ? <div className="notice warn magazine-error">{`Confluence에 연결하지 못해 마지막으로 받은 내용을 보여 줍니다. ${message(state.error)}`}</div> : null}
      {issueLabel(issue) ? <p className="hint magazine-meta">{issueLabel(issue)}</p> : null}
      <IssueFrame src={issueSrc(issue.id)} title={issue.title || `매거진 ${issue.id}`} onError={setError} />
    </>
  );
}
