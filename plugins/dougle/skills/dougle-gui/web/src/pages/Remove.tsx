import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Chain } from '../components/Chain';
import { Chip, CommitLink, ErrorBox, ListTable, MarkChip, StateChip, tok, Loading } from '../components/ui';
import { api, type Err } from '../lib/api';
import { sourceTitle } from '../lib/format';
import { MARKS } from '../lib/labels';
import { followRun, refreshActive } from '../lib/runs';
import { rootOf, type Binding, type Run } from '../lib/types';
import { useLoad } from './Knowledge';

// Cleanup: pick connected sources and fetched packages, see what the choice touches (counted read-only by the
// server), then hand the exact IDs to dougle-remove for deletion. The GUI itself never changes ~/.dougle.
const REMOVE_NOTES = [
  '소스는 그 소스에만 기댄 지식을 지우고, 다른 근거가 있는 지식은 남깁니다.',
  '지식 패키지는 그 패키지에서 가져온 토픽을 내가 덧붙인 주장·정정까지 통째로 지우고 연결을 끊습니다.',
  '지우기 전에 백업을 남기므로 필요하면 되살릴 수 있습니다.',
  '팀 저장소는 바뀌지 않습니다. 지운 소스는 다음 공유하기에서 원격 삭제 후보로 나와, 골라서 반영하면 팀 저장소에서도 빠집니다.',
  '원본 자료(코드, 문서, DB)는 건드리지 않습니다.',
];
interface Source { key: string; title: string; state: string; imported?: boolean; package?: string }
interface Preview {
  sources: Source[]; packages: (Binding & { package?: string })[]; topics: number; claims_only: number; claims_shared: number;
  topics_emptied: number; imported_sources: number;
  topic_list: { key: string; title: string; imported?: boolean; claims_only: number; claims_shared: number }[];
}
type Job = { root: string; seq: number; onDone: (run: Run) => void };

function AllBox({ group, on, total, onChange }: { group: string; on: number; total: number; onChange: (checked: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  // Each group's header box selects all of it, and shows a partial selection as indeterminate.
  useLayoutEffect(() => { if (ref.current) ref.current.indeterminate = on > 0 && on < total; });
  return <label className="box-hit"><input type="checkbox" ref={ref} data-all={group} aria-label="모두 선택" checked={on > 0 && on === total} onChange={ev => onChange(ev.target.checked)} /></label>;
}

// The lists and the selection; drawn anew (selection cleared) whenever the page reloads after a cleanup.
export function RemoveForm({ sources, bindings, job, onStart }: { sources: Source[]; bindings: Binding[]; job: ReactNode; onStart: (run: Run) => void }) {
  const [pkgs, setPkgs] = useState<Set<string>>(new Set());
  const [srcs, setSrcs] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<null | 'busy' | { err: Err } | { preview: Preview; sources: string[]; packages: string[]; seq: number }>(null);
  const [goErrors, setGoErrors] = useState<Err[]>([]);
  const [going, setGoing] = useState(false);
  const known = new Set(bindings.map(b => b.id));
  // A source that came with a listed package goes with that package.
  const pkgOf = (s: Source) => (s.package && known.has(s.package) ? s.package : '');
  const locked = (s: Source) => !!pkgOf(s) && pkgs.has(pkgOf(s));

  // Picking a package picks and locks the sources that came with it; unpicking it releases them.
  const setPackages = (next: Set<string>, changed: string[]) => {
    const nextSrcs = new Set(srcs);
    sources.forEach(s => {
      if (!pkgOf(s) || !changed.includes(pkgOf(s))) return;
      if (next.has(pkgOf(s))) nextSrcs.add(s.key); else nextSrcs.delete(s.key);
    });
    setPkgs(next);
    setSrcs(nextSrcs);
  };
  // A source locked by its picked package goes with that package, so it is not sent as a target of its own.
  const pickedSources = sources.filter(s => srcs.has(s.key) && !locked(s)).map(s => s.key);
  const pickedPackages = bindings.filter(b => pkgs.has(b.id)).map(b => b.id);
  const withPackage = sources.filter(s => srcs.has(s.key) && locked(s)).length;
  const s = pickedSources.length;
  const p = pickedPackages.length;

  const confirmRemoval = async (sourceIds: string[], packageIds: string[]) => {
    if (!sourceIds.length && !packageIds.length) { setConfirm({ err: 'empty_selection' }); return; }
    setConfirm('busy');
    setGoErrors([]);
    setGoing(false);
    try {
      const preview = await api<Preview>(`/api/removal?sources=${encodeURIComponent(sourceIds.join(','))}&packages=${encodeURIComponent(packageIds.join(','))}`);
      setConfirm({ preview, sources: sourceIds, packages: packageIds, seq: Date.now() });
    } catch (e) { setConfirm({ err: e as Err }); }
  };
  const go = async (c: { sources: string[]; packages: string[] }) => {
    setGoing(true);
    try {
      const run = await api<Run>('/api/removal', { body: { action: 'delete', sources: c.sources, packages: c.packages } });
      refreshActive();
      setConfirm(null);
      onStart(run);
    } catch (e) { setGoErrors(l => [...l, e as Err]); setGoing(false); }
  };

  let confirmNode: ReactNode = null;
  if (confirm === 'busy') confirmNode = <Loading text="영향 범위를 세는 중입니다…" />;
  else if (confirm && 'err' in confirm) confirmNode = <ErrorBox err={confirm.err} />;
  else if (confirm) {
    const c = confirm;
    confirmNode = (
      <div className="panel confirm">
        <ConfirmBody preview={c.preview} />
        <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" data-cancel="" onClick={() => setConfirm(null)}>취소</button><button type="button" className="danger" data-go="" disabled={going} onClick={() => go(c)}>삭제 실행</button></div>
        {goErrors.map((e, i) => <ErrorBox key={i} err={e} />)}
      </div>
    );
  }

  // The selection and the delete button sit on top and stay in view while a long source list scrolls;
  // the confirmation opens right under them. Packages come first: there are usually far fewer of them.
  return (
    <form id="remove" onSubmit={ev => ev.preventDefault()}>
      <div className="panel remove-bar"><div className="row" style={{ justifyContent: 'flex-end', margin: 0 }}><span className="hint" id="picked" style={{ marginRight: 'auto' }}>{s || p ? `지식 패키지 ${p}개${withPackage ? `(가져온 소스 ${withPackage}개 함께)` : ''}, 소스 ${s}개 선택` : '정리할 대상을 아래 목록에서 고르세요.'}</span>
        <button type="button" className="danger" data-action="delete" disabled={!(s || p)} onClick={() => confirmRemoval(pickedSources, pickedPackages)}>삭제</button></div></div>
      <div id="confirm">{confirmNode}</div>{job}
      <div className="panel">
        <h2 style={{ marginTop: 0 }}>{`가져온 팀 지식 패키지 ${bindings.length}개`}</h2>
        <p className="hint" style={{ marginTop: 0 }}>패키지를 지우면 연결이 끊깁니다. 그 패키지에서 가져온 지식과 소스가 이 PC에서 지워지고, 팀 저장소는 그대로입니다.</p>
        {bindings.length ? <ListTable><thead><tr><th className="num">#</th><th data-label="" data-card="check"><AllBox group="package" on={pkgs.size} total={bindings.length}
          onChange={on => setPackages(on ? new Set(bindings.map(b => b.id)) : new Set(), bindings.map(b => b.id))} /></th><th data-card="main">저장소</th><th>지식 패키지</th><th>가져온 버전</th><th data-card="state">상태</th></tr></thead><tbody>
          {bindings.map((b, i) => <tr key={b.id}><td className="num hint">{i + 1}</td><td><label className="box-hit"><input type="checkbox" name="package" value={b.id} aria-label={`${b.id} 선택`} checked={pkgs.has(b.id)} onChange={ev => {
            const next = new Set(pkgs);
            if (ev.target.checked) next.add(b.id); else next.delete(b.id);
            setPackages(next, [b.id]);
          }} /></label></td><td>{tok(b.repository.replace(/^github\.com\//, ''))}</td><td>{tok(b.project)}</td><td>{b.merged ? <CommitLink repository={b.repository} sha={b.merged} /> : '아직 없음'}</td><td>{b.pending ? <span className="chip warn">작업 미완료</span> : <span className="chip ok">정상</span>}</td></tr>)}
        </tbody></ListTable> : <p className="empty">가져온 팀 지식 패키지가 없습니다.</p>}
        <h2>{`연결한 소스 ${sources.length}개`}</h2>
        {sources.length ? <ListTable><thead><tr><th className="num">#</th><th data-label="" data-card="check"><AllBox group="source" on={sources.filter(x => srcs.has(x.key)).length} total={sources.length} onChange={on => {
          const next = new Set(srcs);
          sources.forEach(x => { if (locked(x)) return; if (on) next.add(x.key); else next.delete(x.key); });
          setSrcs(next);
        }} /></th><th>ID</th><th data-card="main">대상</th><th data-card="state">상태</th><th>출처</th></tr></thead><tbody>
          {sources.map((x, i) => <tr key={x.key}><td className="num hint">{i + 1}</td><td><label className="box-hit"><input type="checkbox" name="source" value={x.key} data-package={pkgOf(x) || undefined} aria-label={`${x.key} 선택`}
            checked={srcs.has(x.key)} disabled={locked(x)} title={locked(x) ? '고른 지식 패키지와 함께 지웁니다.' : undefined} onChange={ev => {
              const next = new Set(srcs);
              if (ev.target.checked) next.add(x.key); else next.delete(x.key);
              setSrcs(next);
            }} /></label></td><td><a href={`#/source/${encodeURIComponent(x.key)}`}>{tok(x.key)}</a></td><td className="msg">{tok(sourceTitle(x.title))}</td><td><StateChip value={x.state} /></td><td><MarkChip imported={x.imported} /></td></tr>)}
        </tbody></ListTable> : <p className="empty">연결한 소스가 없습니다.</p>}
      </div>
    </form>
  );
}

function ConfirmBody({ preview }: { preview: Preview }) {
  const rows: [string, string][] = [
    ['영향 받는 토픽', `${preview.topics}개`],
    ['지울 claim (고른 대상에만 기대거나 고른 패키지에서 온 토픽에 있음)', `${preview.claims_only}개`],
    ['남길 claim (패키지 밖 토픽에서 다른 소스도 근거로 둠)', `${preview.claims_shared}개`],
    ['모든 claim이 고른 대상에만 기댄 토픽 (토픽째 지울 수 있음)', `${preview.topics_emptied}개`],
  ];
  if (preview.packages.length) rows.push(['함께 정리할 가져온 소스 기록', `${preview.imported_sources}개`]);
  return (
    <>
      <h2 style={{ marginTop: 0 }}>삭제 확인</h2><ul className="hint hint-list">{REMOVE_NOTES.slice(0, 3).map(note => <li key={note}>{note}</li>)}</ul>
      <ul>
        {preview.sources.map(x => <li key={`s${x.key}`}>소스 <code>{x.key}</code>{` ${sourceTitle(x.title)} `}<StateChip value={x.state} /></li>)}
        {preview.packages.map((b, i) => <li key={`p${i}`}>지식 패키지 <strong>{b.project}</strong> <span className="hint">{`${b.repository} ${b.package ?? ''}`}</span></li>)}
      </ul>
      <ListTable className="pkg-info impact"><tbody>{rows.map(([k, v]) => <tr key={k}><th>{tok(k)}</th><td>{tok(v)}</td></tr>)}</tbody></ListTable>
      {preview.topic_list.length ? <details><summary>{`영향 받는 토픽 ${preview.topics}개 보기`}</summary><ListTable><thead><tr><th className="num">#</th><th data-card="main">토픽</th><th>고른 대상에만 기댄 claim</th><th>남길 claim</th></tr></thead><tbody>{preview.topic_list.map((t, i) => (
        <tr key={t.key}><td className="num hint">{i + 1}</td><td><a href={`#/topic/${encodeURIComponent(t.key)}`}>{tok(t.title)}</a>{t.imported ? <>{' '}<Chip label={MARKS.imported} /></> : null}</td><td>{t.claims_only}</td><td>{t.claims_shared}</td></tr>
      ))}</tbody></ListTable></details> : null}
      <div className="notice warn">{`숫자는 노트에 적힌 근거 표시로 센 추정치이며, 실제 삭제는 스킬이 근거를 다시 읽고 판단해 결과를 보고합니다. ${REMOVE_NOTES[3]} ${REMOVE_NOTES[4]}`}</div>
    </>
  );
}

export function PageRemove() {
  const [reload, setReload] = useState(0);
  const [job, setJob] = useState<Job | null>(null);
  const out = useRef<HTMLDivElement>(null);
  const load = useLoad(() => Promise.all([api<Source[]>('/api/sources'), api<{ bindings?: Binding[] }>('/api/overview')]), [reload]);

  // When a cleanup run (or a follow-up that continues it) finishes, the lists are drawn again from the store, with
  // the job kept under them. Runs already handled are skipped, so drawing the job again does not loop.
  const removalDone = (rootId: string) => {
    const handled = new Set<string>();
    const onDone = (done: Run) => {
      if (handled.has(done.id)) return;
      handled.add(done.id);
      if (done.status !== 'done' || !location.hash.startsWith('#/remove')) return;
      setReload(n => n + 1);
      setJob({ root: rootId, seq: Date.now(), onDone });
    };
    return onDone;
  };

  if (load.state === 'loading') return <><h1>정리하기</h1><Loading /></>;
  if (load.state === 'error') return <><h1>정리하기</h1><ErrorBox err={load.err} /></>;
  const [sources, overview] = load.data;
  // A package already deleted here has nothing left to remove; one whose deletion stopped midway stays to resume.
  const bindings = (overview.bindings || []).filter(b => b.holds_knowledge || b.pending);
  const jobNode = (
    <div id="out" ref={out}>{job ? <Chain key={`${job.root}:${job.seq}`} rootId={job.root} onDone={job.onDone} onReady={() => followRun(out.current)} /> : null}</div>
  );
  return (
    <>
      <h1>정리하기</h1><p className="sub">더 이상 쓰지 않는 소스나 가져온 팀 지식 패키지를 삭제합니다. GUI 는 고른 대상을 dougle-remove 스킬에 넘길 뿐입니다.</p>
      <div className="notice ok"><ul style={{ margin: 0, paddingLeft: 18 }}>{REMOVE_NOTES.map(text => <li key={text}>{text}</li>)}</ul></div>
      <RemoveForm key={reload} sources={sources} bindings={bindings} job={jobNode}
        onStart={run => setJob({ root: rootOf(run), seq: Date.now(), onDone: removalDone(rootOf(run)) })} />
    </>
  );
}
