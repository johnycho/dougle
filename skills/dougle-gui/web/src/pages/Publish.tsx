import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { sameRepo } from '../lib/format';
import { startRun } from '../lib/runs';
import type { Binding } from '../lib/types';
import { focusView } from '../lib/view';
import { sharingDefaults, useRunOut } from './common';
import { Loading } from '../components/ui';

interface Question { ref: string; scope: string; case: string; question: string; answer: string; updated: number }
interface Topic { title: string; claims: number; imported?: boolean }

export function PagePublish() {
  const [ready, setReady] = useState<{ bindings: Binding[]; local: Topic[] } | null>(null);
  const [repo, setRepo] = useState('');
  const [scope, setScope] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [history, setHistory] = useState<Question[] | null>(null);
  const [query, setQuery] = useState('');
  const [refs, setRefs] = useState<string[]>([]);
  const [whole, setWhole] = useState(false);
  const out = useRunOut();
  useEffect(() => {
    let live = true;
    (async () => {
      const { bindings, repo: r, project } = await sharingDefaults();
      let topics: Topic[] = [];
      try { topics = await api<Topic[]>('/api/topics'); } catch (_) { /* store may be empty */ }
      const rows = await api<Question[]>('/api/question-history').catch(() => null);
      if (!live) return;
      setHistory(rows);
      setRepo(r);
      setScope(project);
      setReady({ bindings, local: topics.filter(t => !t.imported) });
      focusView();
    })();
    return () => { live = false; };
  }, []);
  if (!ready) return <><h1>공유하기</h1><Loading /></>;
  const { bindings, local } = ready;
  const match = bindings.find(b => sameRepo(b.repository, repo) && scope.trim().split(/\s+/)[0] === b.project);

  const submit = () => out.start(async () => {
    const target = repo.trim();
    const pkg = scope.trim();
    if (!target || !pkg) throw new Error(!target ? 'empty_repo' : 'empty_scope');
    if (refs.length) return startRun('publish', `${target}의 ${pkg} 패키지에 선택한 질문 ${refs.length}개만 공유해 주세요.`, undefined, refs);
    if (!whole && !picked.length) return startRun('publish', `${target}의 ${pkg} 패키지에서 삭제할 항목만 비교해 주세요.`, undefined, []);
    const chosen = whole ? '패키지 전체를 비교해 주세요.'
      : `다음 토픽만 공유해 주세요. ${picked.join(', ')}`;
    return startRun('publish', `${target}의 ${pkg} 지식 패키지에서 ${chosen}`);
  });
  const visible = history?.filter(q => [q.question, q.scope, q.case, q.answer].some(
    v => v.toLowerCase().includes(query.trim().toLowerCase())));
  return (
    <>
      <h1>공유하기</h1>
      <form className="panel" id="publish" onSubmit={ev => { ev.preventDefault(); submit(); }}>
        <h2>내 질문{refs.length ? ` · ${refs.length}개 선택` : ''}</h2>
        {history?.length ? <>
          <input type="search" aria-label="질문 검색" placeholder="질문이나 답변 검색" value={query} onChange={e => setQuery(e.target.value)} />
          <div className="picks">{visible?.map(q => (
            <div key={q.ref}>
              <label className="pick pick-row"><input type="checkbox" checked={refs.includes(q.ref)} disabled={whole || !!picked.length}
                onChange={e => setRefs(e.target.checked ? [...refs, q.ref] : refs.filter(x => x !== q.ref))} />
                <span className="pick-title">{q.question}</span>
                <span className="hint">{new Date(q.updated * 1000).toLocaleDateString('ko-KR')}</span>
              </label>
              <details><summary className="hint">{q.scope}{q.case === 'general' ? '' : ` · ${q.case}`} · 답변 보기</summary><p>{q.answer}</p></details>
            </div>
          ))}{!visible?.length && <p className="hint">검색 결과가 없습니다.</p>}</div>
        </> : <p className="hint">{history ? '아직 공유할 질문이 없습니다.' : '질문 이력을 불러오지 못했습니다.'}</p>}
        <details><summary>토픽이나 패키지로 선택{whole ? ' · 패키지 전체' : picked.length ? ` · ${picked.length}개 선택` : ''}</summary>
          <div className="picks">{local.map((t, i) => (
            <label className="pick pick-row" key={i}><input type="checkbox" name="topic" value={t.title} checked={picked.includes(t.title)}
              disabled={!!refs.length || whole} onChange={ev => setPicked(ev.target.checked ? [...picked, t.title] : picked.filter(x => x !== t.title))} />
              <span className="pick-title">{t.title}</span><span className="chip">{`지식 ${t.claims}개`}</span></label>
          ))}</div>
          <label className="pick"><input type="checkbox" disabled={!!refs.length || !!picked.length} checked={whole}
            onChange={e => setWhole(e.target.checked)} /> 패키지 전체 비교</label>
        </details>
        <label htmlFor="publish-repo">대상 저장소</label>
        <input type="text" id="publish-repo" name="repo" value={repo} onChange={ev => setRepo(ev.target.value)} placeholder="https://github.com/org/knowledge" />
        <label htmlFor="publish-scope">공유할 지식 패키지</label>
        <input type="text" id="publish-scope" name="scope" value={scope} onChange={ev => setScope(ev.target.value)} placeholder="지식 패키지 이름 (예: receiving)" />
        {match && <p className="hint">기존 패키지에서 바뀌는 내용만 보여드립니다.</p>}
        <div className="actions"><button className="primary" disabled={!repo.trim() || !scope.trim() || (!match && !whole && !picked.length && !refs.length)}>{whole || picked.length || refs.length || !match ? '게시 준비' : '삭제 목록 확인'}</button></div>
      </form>
      {out.node}
    </>
  );
}
