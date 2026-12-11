import { useEffect, useRef, useState } from 'react';
import { Chain } from '../components/Chain';
import { AskingChip, ErrorBox, keepQuery, LIST_PAGE_SIZE, ListTable, Pager, SearchBox, SourceChip, UnpublishedChip, WaitingChip, tok, Loading } from '../components/ui';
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

export function PageRuns({ q = '' }: { q?: string }) {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [error, setError] = useState<Err | null>(null);
  const seen = useRef('');
  // The search words (in the address too); the server keeps the jobs that hold them, the chips and pages work on those.
  const query = useRef(q);
  const all = useRef('');
  const load = async (first = false) => {
    try {
      const list = await api<Run[]>(`/api/runs${query.current ? `?q=${encodeURIComponent(query.current)}` : ''}`);
      seen.current = runsSignature(list);
      setRuns(list);
      setError(null);
    } catch (e) { setError(e as Err); }
    // Only on arriving: a search typed on the page keeps the focus in its field.
    if (first) focusView();
  };
  useEffect(() => {
    load(true);
    // A new or changed run reloads the list; while searching, the whole list's changes are what tell it.
    return onRuns(list => {
      const now = runsSignature(list);
      if (query.current) { if (all.current && now !== all.current) load(); all.current = now; }
      else if (seen.current && now !== seen.current) load();
    });
  }, []);
  const search = (next: string) => { query.current = next; runsView.page = 0; keepQuery(next); load(); };
  const head = <><h1 id="runs-page">작업 기록</h1><p className="sub">GUI 에서 실행한 작업입니다. GUI 를 다시 띄워도 남고, 최근 200건까지 보관합니다.</p></>;
  if (error) return <>{head}<ErrorBox err={error} /></>;
  if (!runs) return <>{head}<Loading /></>;
  const t = runsTable(runs, runsView);
  const redraw = () => load();
  return (
    <>
      {head}
      <div className="panel">
        <SearchBox value={query.current} onSearch={search} label="작업 기록 검색" placeholder="요청·결과·단계의 글자로 검색" />
        {t.roots.length ? <div className="runs-filter filter-bar" role="group" aria-label="타입">
          {t.filters.map(([k, label, n]) => (
            <button key={k} type="button" className={runsView.kind === k ? 'filter-chip on' : 'filter-chip'} data-kind={k} aria-pressed={runsView.kind === k} onClick={() => { runsView.kind = k; runsView.page = 0; redraw(); }}>{label}<small>{n}</small></button>
          ))}</div> : null}
        {t.roots.length ? <>
          <ListTable className="runs-table">{runsColumns(t.noted)}<thead><tr><th className="num">#</th><th data-card="time" data-label="">시각</th><th data-card="type">타입</th><th data-card="main">내용</th>{t.noted ? <th>비고</th> : null}<th data-card="state">상태</th></tr></thead><tbody>{t.rows.map(({ no, run: r, last, denied }) => {
            const kind = (KIND_LABEL[r.kind] || r.kind) + (r.kind === 'publish' && last.phase === 'confirm' ? '' : PHASE_LABEL[r.phase] || '');
            const state = last.phase === 'prepare' && last.status === 'done'
              ? <UnpublishedChip />
              : <>{statusText(last.status)}{last.pending_approvals ? <WaitingChip /> : null}{last.pending_questions ? <AskingChip /> : null}</>;
            return (
              <tr key={r.id}><td className="num hint">{no}</td><td>{shortWhen(r.created)}</td><td>{kind}<SourceChip run={r} /></td><td className="msg" title={r.title}><a href={`#/run/${r.id}`}>{tok(r.title)}</a></td>
                {t.noted ? <td>{denied ? <span title="작업 상세의 '실행하지 못한 도구' 목록을 확인해 주세요.">{`실행 못 한 도구 ${denied}`}</span> : <span className="hint">-</span>}</td> : null}<td>{state}</td></tr>
            );
          })}</tbody></ListTable>
          <Pager page={t.page} pages={t.pages} onPage={n => { runsView.page = n; redraw(); window.scrollTo(0, 0); }} />
        </> : <p className="empty">{query.current ? `"${query.current}"에 맞는 작업이 없습니다.` : '아직 실행한 작업이 없습니다.'}</p>}
      </div>
    </>
  );
}

export function PageRun({ runId }: { runId: string }) {
  const [root, setRoot] = useState<string | null>(null);
  useEffect(() => {
    focusView();
    let live = true;
    api<Run>(`/api/runs/${runId}`).then(run => rootOf(run), () => runId /* rendered as not found */).then(r => { if (live) setRoot(r); });
    return () => { live = false; };
  }, []);
  return (
    <>
      <p className="sub"><a href="#/runs">← 작업 기록</a></p><div id="out">{root ? <Chain rootId={root} /> : null}</div>
    </>
  );
}
