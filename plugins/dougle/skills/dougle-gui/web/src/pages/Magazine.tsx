import { useEffect, useRef, useState } from 'react';
import { ErrorBox, ListTable, Loading, tok } from '../components/ui';
import { api, message, type Err } from '../lib/api';
import {
  clearFrameHash, fitFrame, frameError, frameHash, isDate, issuePath, issueSrc, routeDate, sameAddress, makeState, fitIssueToPhone, fitZoom, prepareIssue, scrollToTarget, verifiedText,
  type Draft, type Issue, type MagazineState,
} from '../lib/magazine';
import { onActive, startRun } from '../lib/runs';
import { fitTables } from '../lib/tables';
import { focusView } from '../lib/view';

const currentTheme = () => (window.dougleTheme ? window.dougleTheme.get() : 'light');

export function PageMagazine() {
  const [state, setState] = useState<MagazineState | null>(null);
  const [error, setError] = useState<Err | null>(null);
  const [busy, setBusy] = useState(false);
  const [startError, setStartError] = useState<Err | null>(null);
  const activeId = useRef<string | null | undefined>(undefined);
  const load = async () => {
    try {
      const data = await api<MagazineState>('/api/magazine');
      activeId.current = data.active ? data.active.id : null;
      setState(data);
      setError(null);
    } catch (e) { setError(e as Err); }
  };
  useEffect(() => {
    load().then(focusView);
    // A run starting or ending (here or elsewhere) changes the button; the sidebar poll tells us.
    return onActive(active => {
      const id = active ? active.id : null;
      if (activeId.current !== undefined && id !== activeId.current) load();
    });
  }, []);

  const make = async () => {
    if (!state) return;
    setBusy(true);
    setStartError(null);
    try {
      const run = await startRun('magazine', state.today);
      location.hash = `#/run/${run.id}`;
    } catch (e) {
      setStartError(e as Err);
      setBusy(false);
      load();
    }
  };

  const head = <><h1>매거진</h1><p className="sub">연결한 업무 지식에서 매일 한 주제를 골라, 처음 보는 사람도 읽을 수 있게 정리한 글입니다.</p></>;
  if (error) return <>{head}<ErrorBox err={error} /></>;
  if (!state) return <>{head}<Loading /></>;
  const { disabled, reason } = makeState(state, busy);
  const todayIssue = state.issues.find(i => i.date === state.today);
  const drafts = state.drafts || [];
  const todayDraft = drafts.find(d => d.date === state.today);
  return (
    <>
      {head}
      <div className="panel magazine-make">
        <div className="row" style={{ justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <span>{`오늘(${state.today}) 호`}</span>
          <button type="button" className="primary" id="magazine-make" disabled={disabled} onClick={make}>오늘 호 만들기</button>
        </div>
        {reason === 'today' && todayIssue ? <p className="hint">오늘 호가 이미 있습니다. <a href={issuePath(todayIssue)}>{`제${todayIssue.no}호 보기`}</a></p> : null}
        {reason === 'today' && !todayIssue && todayDraft ? <p className="hint">오늘 호를 작성 중입니다. <a href={issuePath(todayDraft)}>{`제${todayDraft.no}호 미리 보기`}</a></p> : null}
        {reason === 'making' && state.active ? <p className="hint">오늘 호를 만드는 중입니다. <a href={`#/run/${state.active.id}`}>진행 보기</a></p> : null}
        {reason === 'busy' && state.active ? <p className="hint">다른 작업이 실행 중입니다. 끝난 뒤 만들 수 있습니다. <a href={`#/run/${state.active.id}`}>진행 보기</a></p> : null}
        {reason === 'index' ? <div className="notice bad">{message(state.index_error || '')}</div> : null}
        {startError ? <ErrorBox err={startError} /> : null}
      </div>
      {drafts.length ? <details className="panel magazine-drafts"><summary>{`작성 중 ${drafts.length}건`}</summary>
        <p className="hint">외부 단계(실습·다듬기·게시)가 끝나면 목록에 나옵니다. 지금은 미리 보기만 할 수 있습니다.</p>
        <ul>{drafts.map(d => <li key={d.date}><a href={issuePath(d)}>{`제${d.no}호 · ${d.date} · ${d.title || d.date}`}</a> <span className="chip warn">미리 보기</span></li>)}</ul>
      </details> : null}
      <div className="panel">
        {state.issues.length ? (
          <ListTable className="magazine-table"><thead><tr><th>호</th><th data-card="time" data-label="">날짜</th><th data-card="main">제목</th><th>요약</th></tr></thead>
            <tbody>{state.issues.map(i => (
              <tr key={i.date}><td className="nowrap">{`제${i.no}호`}</td><td className="nowrap">{i.date}</td>
                <td className="msg"><a href={issuePath(i)}>{tok(i.title || i.date)}</a></td><td>{i.summary}</td></tr>
            ))}</tbody></ListTable>
        ) : <p className="empty">아직 만든 호가 없습니다.</p>}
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
  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    let observer: ResizeObserver | null = null;
    let seen = '';
    // The frame follows its content's height (a picture tapped larger or back, an image decoded); a table that
    // became wider or narrower than the frame (a turned phone, a resized window) gets or loses the line saying it
    // scrolls sideways first, and a screenshot decoded meanwhile gets its own width for the tap.
    const fit = () => {
      if (frame.contentDocument) {
        fitTables(frame.contentDocument);
        fitZoom(frame.contentDocument);
      }
      fitFrame(frame);
    };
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
      fit();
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
  return <iframe ref={ref} className="magazine-frame" title={title} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" src={src} />;
}

// `route` is the address part after #/magazine/: `2026-12-11_재고실사`, or an older `2026-12-11`. The issue is found by
// the date (its first ten characters); the address is then set to the issue's current one without a new history entry.
export function PageIssue({ route }: { route: string }) {
  const date = routeDate(route);
  const [issue, setIssue] = useState<(Partial<Issue> & Draft) | null>(null);
  const [error, setError] = useState<Err | null>(null);
  useEffect(() => {
    if (!isDate(date)) { setError('invalid_date'); return; }
    let live = true;
    setIssue(null);
    setError(null);
    // The list says whether the issue exists, so a missing one is an error here instead of a page in the frame.
    api<MagazineState>('/api/magazine').then(state => {
      if (!live) return;
      if (state.index_error) { setError(state.index_error); return; }
      // A draft opens too, as a preview.
      const draft = (state.drafts || []).find(d => d.date === date);
      const found = state.issues.find(i => i.date === date) || (draft ? { ...draft, state: 'draft' as const } : undefined);
      if (!found) { setError('magazine_not_found'); return; }
      setIssue(found);
      const path = issuePath(found);
      if (!sameAddress(location.hash, path)) history.replaceState(history.state, '', path);
      focusView();
    }, e => { if (live) setError(e as Err); });
    return () => { live = false; };
  }, [route]);
  const back = <p className="sub"><a href="#/magazine">← 매거진</a></p>;
  if (error) return <>{back}<ErrorBox err={error} /></>;
  if (!issue) return <>{back}<Loading /></>;
  return (
    <>
      {back}
      {issue.state === 'draft' ? <div className="notice warn magazine-preview">미리 보기입니다. 작성 중인 호라 외부 단계(실습·다듬기·게시)가 끝나면 목록에 나옵니다.</div> : null}
      <p className="hint magazine-meta">{[`제${issue.no}호`, issue.date, verifiedText(issue.verified)].filter(Boolean).join(' · ')}</p>
      <IssueFrame src={issueSrc(date)} title={issue.title || `매거진 ${date}`} onError={setError} />
    </>
  );
}
