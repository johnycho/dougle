import { useEffect, useRef, useState } from 'react';
import { ErrorBox, ListTable, Loading, tok } from '../components/ui';
import { api, message, type Err } from '../lib/api';
import { fitFrame, isDate, issueHtml, makeState, prepareIssue, verifiedText, type Issue, type MagazineState } from '../lib/magazine';
import { onActive, startRun } from '../lib/runs';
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
  return (
    <>
      {head}
      <div className="panel magazine-make">
        <div className="row" style={{ justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <span>{`오늘(${state.today}) 호`}</span>
          <button type="button" className="primary" id="magazine-make" disabled={disabled} onClick={make}>오늘 호 만들기</button>
        </div>
        {reason === 'today' && todayIssue ? <p className="hint">오늘 호가 이미 있습니다. <a href={`#/magazine/${todayIssue.date}`}>{`제${todayIssue.no}호 보기`}</a></p> : null}
        {reason === 'making' && state.active ? <p className="hint">오늘 호를 만드는 중입니다. <a href={`#/run/${state.active.id}`}>진행 보기</a></p> : null}
        {reason === 'busy' && state.active ? <p className="hint">다른 작업이 실행 중입니다. 끝난 뒤 만들 수 있습니다. <a href={`#/run/${state.active.id}`}>진행 보기</a></p> : null}
        {reason === 'index' ? <div className="notice bad">{message(state.index_error || '')}</div> : null}
        {startError ? <ErrorBox err={startError} /> : null}
      </div>
      <div className="panel">
        {state.issues.length ? (
          <ListTable className="magazine-table"><thead><tr><th>호</th><th data-card="time" data-label="">날짜</th><th data-card="main">제목</th><th>요약</th></tr></thead>
            <tbody>{state.issues.map(i => (
              <tr key={i.date}><td className="nowrap">{`제${i.no}호`}</td><td className="nowrap">{i.date}</td>
                <td className="msg"><a href={`#/magazine/${i.date}`}>{tok(i.title || i.date)}</a></td><td>{i.summary}</td></tr>
            ))}</tbody></ListTable>
        ) : <p className="empty">아직 만든 호가 없습니다.</p>}
      </div>
    </>
  );
}

// An issue page in a sandboxed frame: no script runs in it (no allow-scripts) and the server's policy blocks every
// request; same-origin only so the GUI can size the frame, match its theme and open links in a new tab.
export function IssueFrame({ html, title }: { html: string; title: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    let observer: ResizeObserver | null = null;
    const fit = () => { fitFrame(frame); };
    const theme = () => { if (frame.contentDocument) prepareIssue(frame.contentDocument, currentTheme()); };
    const onLoad = () => {
      const doc = frame.contentDocument;
      if (!doc) return;
      prepareIssue(doc, currentTheme());
      fit();
      // Screenshots (data: images) can be large and decode after the load; each one resizes the frame when ready.
      doc.querySelectorAll('img').forEach(img => img.addEventListener('load', fit));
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
      themeWatch.disconnect();
      observer?.disconnect();
    };
  }, [html]);
  return <iframe ref={ref} className="magazine-frame" title={title} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" srcDoc={html} />;
}

export function PageIssue({ date }: { date: string }) {
  const [issue, setIssue] = useState<Issue | null>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<Err | null>(null);
  useEffect(() => {
    if (!isDate(date)) { setError('invalid_date'); return; }
    let live = true;
    Promise.all([api<MagazineState>('/api/magazine'), issueHtml(date)]).then(([state, text]) => {
      if (!live) return;
      setIssue(state.issues.find(i => i.date === date) || null);
      setHtml(text);
      focusView();
    }, e => { if (live) setError(e as Err); });
    return () => { live = false; };
  }, [date]);
  const back = <p className="sub"><a href="#/magazine">← 매거진</a></p>;
  if (error) return <>{back}<ErrorBox err={error} /></>;
  if (html === null) return <>{back}<Loading /></>;
  return (
    <>
      {back}
      <p className="hint magazine-meta">{issue ? [`제${issue.no}호`, issue.date, verifiedText(issue.verified)].filter(Boolean).join(' · ') : date}</p>
      <IssueFrame html={html} title={issue?.title || `매거진 ${date}`} />
    </>
  );
}
