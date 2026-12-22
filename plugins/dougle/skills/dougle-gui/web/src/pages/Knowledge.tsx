import { useEffect, useState, type FormEvent } from 'react';
import { CommitLink, ErrorBox, FreshChip, HintList, Legend, ListTable, Markdown, MarkChip, ProvenanceChip, StateChip, Chip, tok, Loading } from '../components/ui';
import { api, type Err } from '../lib/api';
import { observedLines, sourceTitle, when } from '../lib/format';
import { MARKS } from '../lib/labels';
import type { Binding } from '../lib/types';
import { useFocusView } from '../lib/view';

// A page's data: still loading, failed with an error, or here.
export type Load<T> = { state: 'loading' } | { state: 'error'; err: Err } | { state: 'ok'; data: T };
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []): Load<T> {
  const [result, setResult] = useState<Load<T>>({ state: 'loading' });
  useEffect(() => {
    let live = true;
    setResult({ state: 'loading' });
    load().then(data => { if (live) setResult({ state: 'ok', data }); }, err => { if (live) setResult({ state: 'error', err }); });
    return () => { live = false; };
  }, deps);
  useFocusView(result.state);
  return result;
}

interface Overview {
  exists: boolean; root: string; topics: number; claims: number; sources: number; conflicts: number;
  freshness?: Record<string, number>; bindings?: Binding[];
}
interface TopicCard { key: string; title: string; about: string; claims: number; freshness: Record<string, number>; imported?: boolean; conflicts?: number; collection?: string }
interface Hit { type: string; key: string; claim?: string; title: string; freshness?: string; snippet: string }

function Search() {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<'none' | 'busy' | { q: string; hits: Hit[] } | { err: Err }>('none');
  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    const query = q.trim();
    if (!query) { setResults('none'); return; }
    setResults('busy');
    try { setResults({ q: query, hits: await api<Hit[]>('/api/search?q=' + encodeURIComponent(query)) }); }
    catch (e) { setResults({ err: e as Err }); }
  };
  return (
    <>
      <form className="search" id="search" onSubmit={submit}><input type="text" name="q" value={q} onChange={ev => setQ(ev.target.value)} placeholder="토픽, claim, 소스 검색 (예: 회송 메일)" autoComplete="off" /><button className="primary">검색</button></form>
      <div id="results">{results === 'none' ? null : results === 'busy' ? <Loading text="검색 중입니다…" /> : 'err' in results ? <ErrorBox err={results.err} /> : (
        <div className="panel"><div className="row" style={{ justifyContent: 'space-between' }}><strong>{`검색 결과 ${results.hits.length}건`}</strong><a href={`#/ask?q=${encodeURIComponent(results.q)}`}>이 내용으로 질문하기 →</a></div>
          {results.hits.length ? results.hits.map((hit, i) => {
            const href = hit.type === 'source' ? `#/source/${encodeURIComponent(hit.key)}` : `#/topic/${encodeURIComponent(hit.key)}${hit.claim ? '/' + encodeURIComponent(hit.claim) : ''}`;
            const kind = ({ topic: '토픽', claim: 'claim', source: '소스' } as Record<string, string>)[hit.type];
            return <div className="result" key={i}><div className="row"><span className="chip">{kind}</span><a href={href}>{hit.title}</a>{hit.freshness ? <FreshChip value={hit.freshness} /> : null}</div><div className="snip">{hit.snippet}</div></div>;
          }) : <p className="empty">일치하는 지식이 없습니다. 질문하기를 쓰면 원본 자료에서 찾아봅니다.</p>}</div>
      )}</div>
    </>
  );
}

export function PageKnowledge() {
  const load = useLoad(() => Promise.all([api<Overview>('/api/overview'), api<TopicCard[]>('/api/topics')]));
  if (load.state === 'loading') return <><h1>지식</h1><Loading /></>;
  if (load.state === 'error') return <><h1>지식</h1><ErrorBox err={load.err} /></>;
  const [overview, topics] = load.data;
  if (!overview.exists) {
    return <><h1>지식</h1><div className="panel"><p><code>{overview.root}</code> 에 아직 지식이 없습니다.</p>
      <p>먼저 <a href="#/connect">연결하기</a>로 자료를 연결하거나 <a href="#/fetch">가져오기</a>로 팀 지식을 받아 주세요.</p></div></>;
  }
  const fresh = overview.freshness || {};
  // Only repositories whose fetched knowledge is here; a package deleted here or only published to is not shown.
  const bindings = (overview.bindings || []).filter(b => b.holds_knowledge || b.pending);
  return (
    <>
      <h1>지식</h1><p className="sub"><code>{overview.root}</code></p>
      <div className="stats">
        <div className="stat"><b>{overview.topics}</b><span>토픽</span></div>
        <div className="stat"><b>{overview.claims}</b><span>claim</span></div>
        <div className="stat"><b>{overview.sources}</b><span>소스</span></div>
        <div className="stat"><b>{fresh.needs_recheck || 0}</b><span>재확인 필요</span></div>
        <div className="stat"><b>{overview.conflicts}</b><span>충돌, 미해결 표시</span></div>
      </div>
      <Legend kind="knowledge" />
      {bindings.length ? <div className="panel"><h2 style={{ marginTop: 0 }}>연결된 팀 지식 저장소</h2>
        <ListTable><thead><tr><th className="num">#</th><th data-card="main">저장소</th><th>지식 패키지</th><th title="팀 저장소에서 마지막으로 가져온 커밋">가져온 버전</th><th data-card="time">가져온 일시</th><th title="이 PC에서 마지막으로 올린 커밋">올린 버전</th><th data-card="state">상태</th></tr></thead><tbody>{bindings.map((b, i) => (
          <tr key={b.id || b.repository + b.project}>
            <td className="num hint">{i + 1}</td>
            <td><a href={`https://${b.repository}`} target="_blank" rel="noopener noreferrer">{tok(b.repository.replace(/^github\.com\//, ''))}</a></td>
            <td>{tok(b.project)}</td>
            <td>{b.merged ? <CommitLink repository={b.repository} sha={b.merged} /> : '아직 없음'}</td>
            <td className="nowrap">{b.operation_kind === 'fetch' && b.operation_at ? when(b.operation_at) : '-'}</td>
            <td>{b.published ? <CommitLink repository={b.repository} sha={b.published} /> : '없음'}</td>
            <td>{b.pending ? <span className="chip warn">작업 미완료</span> : <span className="chip ok">정상</span>}</td></tr>
        ))}</tbody></ListTable>
        <HintList summary="지식 패키지는 팀 저장소에 공유되는 단위입니다(예: receiving)." points={['저장소 하나에 여러 패키지가 있을 수 있습니다.', "팀 지식 저장소에서 가져온 내용은 이 PC에서 원본을 직접 확인한 것이 아니라 모두 '재확인 필요'로 표시됩니다.", '관련 질문을 하면 그때 원본을 재확인하고 답합니다.']} /></div> : null}
      <Search />
      <h2>{`토픽 ${topics.length}개`}</h2>
      <div className="grid">{topics.map(t => (
        <a className="card" key={t.key} href={`#/topic/${encodeURIComponent(t.key)}`}>
          <h3>{t.title}</h3><p>{t.about}</p>
          <div className="chips"><span className="chip">{`claim ${t.claims}`}</span>{Object.entries(t.freshness).map(([k, v]) => <FreshChip key={k} value={k} count={v} />)}<MarkChip imported={t.imported} />{t.conflicts ? <Chip label={MARKS.conflict} suffix={' ' + t.conflicts} /> : null}{t.collection ? <span className="chip">{t.collection}</span> : null}</div>
        </a>
      ))}</div>
    </>
  );
}

interface Topic { title: string; header: string; text: string; imported?: boolean; freshness: Record<string, number>; claims: { id: string; title: string; body: string; provenance?: string; freshness: string; conflict?: boolean }[] }

export function PageTopic({ topicKey, claimId }: { topicKey: string; claimId?: string }) {
  const load = useLoad(() => api<Topic>('/api/topics/' + encodeURIComponent(topicKey)));
  useEffect(() => {
    if (load.state === 'ok' && claimId) { const el = document.getElementById('claim-' + claimId); if (el) el.scrollIntoView({ block: 'start' }); }
  }, [load.state]);
  if (load.state === 'loading') return <Loading />;
  if (load.state === 'error') return <ErrorBox err={load.err} />;
  const topic = load.data;
  return (
    <>
      <p className="sub"><a href="#/">← 지식</a></p>
      <h1>{topic.title}</h1>
      <div className="chips" style={{ marginBottom: 14 }}><MarkChip imported={topic.imported} />{Object.entries(topic.freshness).map(([k, v]) => <FreshChip key={k} value={k} count={v} />)}</div>
      <div className="panel"><Markdown text={topic.header} /></div>
      <Legend kind="knowledge" />
      <div className="row" style={{ margin: '10px 0' }}><a href={`#/ask?q=${encodeURIComponent(topic.title + '에 대해 알려 주세요')}`}><button>이 토픽으로 질문하기</button></a></div>
      <div className="panel">{topic.claims.length ? topic.claims.map(c => (
        <section key={c.id} className={`claim${c.id === claimId ? ' target' : ''}`} id={`claim-${c.id}`}>
          <h3><span className="cid">{c.id}</span>{` ${c.title}`}</h3>
          <div className="chips" style={{ marginBottom: 6 }}><ProvenanceChip value={c.provenance} /><FreshChip value={c.freshness} />{c.conflict ? <Chip label={MARKS.conflict} /> : null}</div>
          <Markdown text={c.body} />
        </section>
      )) : <Markdown text={topic.text} />}</div>
    </>
  );
}

interface Source { published?: string[]; key: string; title: string; state: string; observed: string; location?: string; imported?: boolean; package?: string }

// The observed note as a short timeline: one item per date, with the dates set apart.
// A GitHub source's commits in the note ("reload 2026-11-06: fe3c2ae") link to that commit.
const COMMIT = /(?<![\w-])([0-9a-f]{7,40})(?![\w-])/;

function ObservedList({ observed, location }: { observed: string; location?: string }) {
  const lines = observedLines(observed);
  const repository = /^https?:\/\/(github\.com\/[\w.-]+\/[\w.-]+)/.exec(location || '')?.[1].replace(/\.git$/, '');
  const commits = (text: string) => repository
    ? text.split(COMMIT).map((part, k) => k % 2 ? <CommitLink key={k} repository={repository} sha={part} /> : tok(part))
    : tok(text);
  const dated = (line: string) => line.split(/(\d{4}-\d{2}-\d{2})/).map((part, k) => k % 2 ? <span key={k} className="obs-date">{part}</span> : <span key={k}>{commits(part)}</span>);
  if (!lines.length) return null;
  return <ul className="obs">{lines.map((line, n) => <li key={n}>{dated(line)}</li>)}</ul>;
}

function Destinations({ source }: { source: Source }) {
  return source.published?.length ? <div className="chips">{source.published.map(repo =>
    <a className="chip" key={repo} href={`https://github.com/${repo}`} target="_blank" rel="noreferrer">{repo}</a>
  )}</div> : <span className="hint">게시 기록 없음</span>;
}

export function PageSources() {
  const [query, setQuery] = useState('');
  const load = useLoad(() => api<Source[]>('/api/sources'));
  if (load.state === 'loading') return <><h1>자료 관리</h1><Loading /></>;
  if (load.state === 'error') return <><h1>자료 관리</h1><ErrorBox err={load.err} /></>;
  const sources = load.data.filter(s => [s.key, s.title, ...(s.published || [])].some(
    text => text.toLowerCase().includes(query.trim().toLowerCase())));
  return (
    <>
      <h1>자료 관리</h1>
      <div className="panel">
        <input type="search" aria-label="자료 검색" placeholder="자료 이름이나 저장소 검색" value={query} onChange={e => setQuery(e.target.value)} />
        <ListTable><thead><tr><th data-card="main">연결한 자료</th><th>게시한 저장소</th><th className="fit" data-label="">관리</th></tr></thead><tbody>
          {sources.map(s => <tr key={s.key}>
            <td className="observed"><a href={`#/source/${encodeURIComponent(s.key)}`}>{sourceTitle(s.title)}</a>
              <details><summary className="hint">{s.key} · 확인 내역</summary>
                <StateChip value={s.state} /><ObservedList observed={s.observed} location={s.location} />
              </details>
            </td>
            <td><Destinations source={s} /></td>
            <td><a href={`#/remove/${encodeURIComponent(s.key)}`} aria-label={`${sourceTitle(s.title)} 삭제`}>삭제</a></td>
          </tr>)}
        </tbody></ListTable>
        {!sources.length && <p className="empty">{load.data.length ? '검색 결과가 없습니다.' : <a href="#/connect">자료 연결하기</a>}</p>}
      </div>
    </>
  );
}

interface Unit { id: string; title: string }

function MaterialText({ sourceKey, unit }: { sourceKey: string; unit: string }) {
  const load = useLoad(() => api<{ text: string }>(`/api/sources/${encodeURIComponent(sourceKey)}/${unit}`));
  if (load.state === 'loading') return <Loading />;
  if (load.state === 'error') return <ErrorBox err={load.err} />;
  return <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{load.data.text}</div>;
}

export function PageSource({ sourceKey }: { sourceKey: string }) {
  const [open, setOpen] = useState('');
  const load = useLoad(() => api<Source & { text: string; units?: Unit[] }>('/api/sources/' + encodeURIComponent(sourceKey)));
  if (load.state === 'loading') return <Loading />;
  if (load.state === 'error') return <ErrorBox err={load.err} />;
  const source = load.data;
  return (
    <>
      <p className="sub"><a href="#/sources">← 자료 관리</a></p><h1>{source.title}</h1>
      <div className="chips" style={{ marginBottom: 14 }}><StateChip value={source.state} /><MarkChip imported={source.imported} /></div>
      <p>게시한 저장소</p><Destinations source={source} />
      {!!source.units?.length && <div className="panel"><h2>자료 내용</h2>{source.units.map(unit =>
        <details key={unit.id} open={open === unit.id} onToggle={ev => {
          if (ev.currentTarget.open) setOpen(unit.id);
          else setOpen(current => current === unit.id ? '' : current);
        }}>
          <summary>{unit.title}</summary>
          {open === unit.id && <MaterialText sourceKey={source.key} unit={unit.id} />}
        </details>
      )}</div>}
      <p><a href={`#/remove/${encodeURIComponent(source.key)}`}>이 자료 삭제</a></p>
      <div className="panel"><Markdown text={source.text.split('\n').slice(1).join('\n')} /></div>
      <Legend kind="source" />
    </>
  );
}
