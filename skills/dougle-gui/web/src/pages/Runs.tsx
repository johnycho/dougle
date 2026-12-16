import { useEffect, useRef, useState } from 'react';
import { Chain } from '../components/Chain';
import { FindBar, Hl, Snippet, useRangeFind } from '../components/Highlight';
import { AskingChip, ErrorBox, keepQuery, LIST_PAGE_SIZE, ListTable, Pager, SearchBox, SearchCount, SourceChip, UnpublishedChip, WaitingChip, Loading, waitsForConfirm } from '../components/ui';
import { carriedSearch, carrySearch, dropCarried, searchWords } from '../lib/highlight';
import { api, type Err } from '../lib/api';
import { shortWhen } from '../lib/format';
import { KIND_LABEL, PHASE_LABEL, statusText } from '../lib/labels';
import { onRuns } from '../lib/runs';
import { rootOf, type Run } from '../lib/types';
import { focusView } from '../lib/view';

export const runsSignature = (runs: Run[]) => runs.map(r => `${r.id}:${r.status}:${r.pending_approvals || 0}:${r.pending_questions || 0}`).join(',');

// The run list's kind filter and page; kept while the page redraws on new runs, reset when the GUI reloads.
export const RUNS_PAGE_SIZE = LIST_PAGE_SIZE;
export const runsView = { kind: 'all', page: 0 };

// One row per job: a publish confirmation and follow-up instructions go with the run they continue, and the row
// shows the job's latest state. A confirmation whose preparation was already dropped from the list is a row of its
// own. The kind filter and the page are applied here; a filter that no longer matches any job falls back to all,
// and a page past the end (after a filter change) goes to the last.
export function runsTable(runs: Run[], view: { kind: string; page: number }) {
  const ids = new Set(runs.map(r => r.id));
  const jobOf = (r: Run) => ids.has(rootOf(r)) ? rootOf(r) : r.id;
  const roots = runs.filter(r => jobOf(r) === r.id);
  const chainOf = (r: Run) => runs.filter(x => jobOf(x) === r.id).sort((a, b) => b.created - a.created);
  // Tools that could not run (denied card, blocked during preparation, outside the allow list) need a look.
  const denied = roots.map(r => chainOf(r).reduce((n, x) => n + (x.denials || []).length, 0));
  const kinds = Object.keys(KIND_LABEL).filter(k => roots.some(r => r.kind === k));
  if (view.kind !== 'all' && !kinds.includes(view.kind)) view.kind = 'all';
  const shown = roots.map((r, i) => [r, i] as const).filter(([r]) => view.kind === 'all' || r.kind === view.kind);
  const pages = Math.max(1, Math.ceil(shown.length / RUNS_PAGE_SIZE));
  view.page = Math.min(view.page, pages - 1);
  // Rows are numbered in the filtered list, newest first, so page 2 goes on from 21.
  const start = view.page * RUNS_PAGE_SIZE;
  const rows = shown.slice(start, start + RUNS_PAGE_SIZE)
    .map(([r, i], n) => ({ no: start + n + 1, run: r, last: chainOf(r)[0], denied: denied[i] }));
  const filters = [['all', '전체', roots.length] as const, ...kinds.map(k => [k, KIND_LABEL[k], roots.filter(r => r.kind === k).length] as const)];
  return { roots, rows, pages, page: view.page, filters, noted: denied.some(Boolean) };
}

// The list's columns have set widths (app.css, `table-layout: fixed`), so a filter or a page never changes them:
// every view lays out like 전체. The content column takes the rest and wraps everything, long links included.
export const RUNS_COLUMNS = ['no', 'time', 'type', 'main', 'note', 'state'] as const;
export function runsColumns(noted: boolean) {
  return <colgroup>{RUNS_COLUMNS.filter(c => noted || c !== 'note').map(c => <col key={c} className={`c-${c}`} />)}</colgroup>;
}

// A job row's line of where the search words are, when its title (the text the row shows) lacks some of them: the
// first run's, or a later run's of the same job (a confirmation's result, a follow-up's step).
export function jobSnippet(runs: Run[], root: Run, words: string[]): string {
  const title = root.title.toLowerCase();
  if (!words.length || words.every(w => title.includes(w))) return '';
  return root.snippet || runs.find(x => rootOf(x) === root.id && x.snippet)?.snippet || '';
}

export function PageRuns({ q = '' }: { q?: string }) {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [error, setError] = useState<Err | null>(null);
  const [busy, setBusy] = useState(false);
  const seen = useRef('');
  // The search words (in the address too); the server keeps the jobs that hold them, the chips and pages work on those.
  // Back from a run whose search bar changed the words, the list searches those (lib/highlight.ts).
  const query = useRef(carriedSearch('runs', q));
  // The words the shown list was found by: the ones marked in it.
  const shownFor = useRef('');
  const all = useRef('');
  const asked = useRef(0);
  const pending = useRef<AbortController | null>(null);
  // The last whole list: an emptied search shows it at once while a fresh copy is asked for.
  const whole = useRef<Run[] | null>(null);
  const load = async (first = false) => {
    const n = ++asked.current;
    const words = query.current;
    pending.current?.abort();
    const control = typeof AbortController !== 'undefined' ? new AbortController() : null;
    pending.current = control;
    setBusy(true);
    try {
      const list = await api<Run[]>(`/api/runs${words ? `?q=${encodeURIComponent(words)}` : ''}`, { signal: control?.signal });
      // A slower answer to earlier words never replaces the answer to the last ones.
      if (n !== asked.current) return;
      if (!words) whole.current = list;
      seen.current = runsSignature(list);
      shownFor.current = words;
      setRuns(list);
      setError(null);
    } catch (e) { if (n === asked.current && (e as Error)?.name !== 'AbortError') setError(e as Err); }
    if (n === asked.current) setBusy(false);
    // Only on arriving: a search typed on the page keeps the focus in its field.
    if (first) focusView();
  };
  useEffect(() => {
    dropCarried('runs');
    if (query.current !== q) keepQuery(query.current);
    load(true);
    // A new or changed run reloads the list; while searching, the whole list's changes are what tell it.
    const off = onRuns(list => {
      const now = runsSignature(list);
      if (query.current) { if (all.current && now !== all.current) load(); all.current = now; }
      else if (seen.current && now !== seen.current) load();
    });
    return () => { off(); pending.current?.abort(); };
  }, []);
  const search = (next: string) => {
    query.current = next;
    runsView.page = 0;
    keepQuery(next);
    // Emptied: the whole list (first page) at once, no '검색 결과 없음' or marks left from the last words.
    if (!next && whole.current) { shownFor.current = ''; setRuns(whole.current.slice()); }
    load();
  };
  const head = <><h1 id="runs-page">작업 기록</h1><p className="sub">GUI 에서 실행한 작업입니다. GUI 를 다시 실행해도 남고, 최근 200건까지 보관합니다.</p></>;
  if (error) return <>{head}<ErrorBox err={error} /></>;
  if (!runs) return <>{head}<Loading /></>;
  const t = runsTable(runs, runsView);
  const redraw = () => load();
  const words = searchWords(shownFor.current);
  return (
    <>
      {head}
      <div className="panel">
        <SearchBox value={query.current} onSearch={search} label="작업 기록 검색" placeholder="요청·결과·단계의 글자로 검색">
          <SearchCount q={query.current} busy={busy && shownFor.current !== query.current} total={t.roots.length} />
        </SearchBox>
        {t.roots.length ? <div className="runs-filter filter-bar" role="group" aria-label="타입">
          {t.filters.map(([k, label, n]) => (
            <button key={k} type="button" className={runsView.kind === k ? 'filter-chip on' : 'filter-chip'} data-kind={k} aria-pressed={runsView.kind === k} onClick={() => { runsView.kind = k; runsView.page = 0; redraw(); }}>{label}<small>{n}</small></button>
          ))}</div> : null}
        {t.roots.length ? <>
          <ListTable className="runs-table">{runsColumns(t.noted)}<thead><tr><th className="num">#</th><th data-card="time" data-label="">시각</th><th data-card="type">타입</th><th data-card="main">내용</th>{t.noted ? <th>비고</th> : null}<th data-card="state">상태</th></tr></thead><tbody>{t.rows.map(({ no, run: r, last, denied }) => {
            const kind = (KIND_LABEL[r.kind] || r.kind) + (r.kind === 'publish' && last.phase === 'confirm' ? '' : PHASE_LABEL[r.phase] || '');
            const state = waitsForConfirm(last)
              ? <UnpublishedChip />
              : <>{statusText(last.status)}{last.pending_approvals ? <WaitingChip /> : null}{last.pending_questions ? <AskingChip /> : null}</>;
            return (
              <tr key={r.id}><td className="num hint">{no}</td><td>{shortWhen(r.created)}</td><td>{kind}<SourceChip run={r} /></td><td className="msg" title={r.title}><a href={`#/run/${r.id}${words.length ? `?q=${encodeURIComponent(shownFor.current)}` : ''}`}><Hl text={r.title} words={words} /></a><Snippet text={jobSnippet(runs, r, words)} words={words} /></td>
                {t.noted ? <td>{denied ? <span title="작업 상세의 '실행하지 못한 도구' 목록을 확인해 주세요.">{`실행 못 한 도구 ${denied}`}</span> : <span className="hint">-</span>}</td> : null}<td>{state}</td></tr>
            );
          })}</tbody></ListTable>
          <Pager page={t.page} pages={t.pages} onPage={n => { runsView.page = n; redraw(); window.scrollTo(0, 0); }} />
        </> : <p className="empty">{query.current ? `"${query.current}"에 맞는 작업이 없습니다.` : '아직 실행한 작업이 없습니다.'}</p>}
      </div>
    </>
  );
}

// `q` is the list's search: it fills the search bar above the job and its words are marked in what the page shows
// (title, request, answer, steps, the comparison), live while the job runs. Words changed there go into the address
// and become the list's search when the user goes back (the back link carries them too).
export function PageRun({ runId, q = '' }: { runId: string; q?: string }) {
  const [root, setRoot] = useState<string | null>(null);
  const [find, setFind] = useState(q);
  const out = useRef<HTMLDivElement>(null);
  const found = useRangeFind(out, find);
  useEffect(() => {
    focusView();
    let live = true;
    api<Run>(`/api/runs/${runId}`).then(run => rootOf(run), () => runId /* rendered as not found */).then(r => { if (live) setRoot(r); });
    return () => { live = false; };
  }, []);
  const changeFind = (next: string) => {
    setFind(next);
    const path = `#/run/${runId}${next ? `?q=${encodeURIComponent(next)}` : ''}`;
    if (location.hash !== path) history.replaceState(history.state, '', path);
    carrySearch('runs', q, next);
  };
  return (
    <>
      <p className="sub"><a href={`#/runs${find ? `?q=${encodeURIComponent(find)}` : ''}`}>← 작업 기록</a></p>
      <FindBar value={find} onChange={changeFind} count={find ? found.count : 0} index={found.index} onMove={found.move} label="이 작업에서 찾기" />
      <div id="out" ref={out}>{root ? <Chain rootId={root} /> : null}</div>
    </>
  );
}
