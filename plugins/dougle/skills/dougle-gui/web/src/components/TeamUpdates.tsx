import { useEffect, useState } from 'react';
import { api, type Err } from '../lib/api';
import { onRuns, startRun } from '../lib/runs';
import { ErrorBox } from './ui';

interface Update {
  ref: string; latest: string; repository: string; branch: string; project: string;
}
interface Counts { added: number; changed: number; removed: number; conflicts: number }

function Notice({ item, dismiss }: { item: Update; dismiss: () => void }) {
  const [counts, setCounts] = useState<Counts | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState<Err | null>(null);
  const inspect = async () => {
    setBusy('details'); setErr(null);
    try { setCounts(await api<Counts>(`/api/team-updates/${item.ref}/${item.latest}`)); }
    catch (e) { setErr(e as Err); }
    finally { setBusy(''); }
  };
  const fetchPackage = async () => {
    setBusy('fetch'); setErr(null);
    try {
      const run = await startRun('fetch', `https://${item.repository}의 ${item.branch} 브랜치에서 knowledge/${item.project}/ 패키지만 가져와 합쳐 주세요.`);
      location.hash = '#/run/' + run.id;
      dismiss();
    } catch (e) { setErr(e as Err); }
    finally { setBusy(''); }
  };
  return <section className="panel team-update" aria-label="팀 지식 업데이트">
    <div className="row">
      <div className="team-title"><strong>{item.project} 팀 지식이 바뀌었습니다.</strong>
        <div className="hint">{item.repository.replace('github.com/', '')} · {item.branch} · {item.latest.slice(0, 7)}</div>
      </div>
      <div className="row">
        <button type="button" className="primary" disabled={!!busy} onClick={fetchPackage}>가져오기</button>
        {!counts && <button type="button" disabled={!!busy} onClick={inspect}>{busy === 'details' ? '확인 중…' : '변경 내용 보기'}</button>}
        <button type="button" className="mini" disabled={!!busy} onClick={dismiss}>나중에</button>
      </div>
    </div>
    {counts && <div className="row team-counts" role="status">
      <span>추가 {counts.added}건</span><span>변경 {counts.changed}건</span><span>삭제 {counts.removed}건</span>
      <span className={counts.conflicts ? 'chip warn' : ''}>이 중 미해결 충돌 {counts.conflicts}건</span>
    </div>}
    {err && <ErrorBox err={err} />}
  </section>;
}

// One background check on opening the GUI. A completed sync invalidates the old comparison.
export function TeamUpdates() {
  const [items, setItems] = useState<Update[]>([]);
  useEffect(() => {
    let request: AbortController | undefined;
    const check = () => {
      request?.abort();
      const { signal } = request = new AbortController();
      api<Update[]>('/api/team-updates', { signal }).then(rows => {
        if (!signal.aborted) setItems(rows);
      }).catch(() => {});
    };
    check();
    let previous: Set<string> | undefined;
    const off = onRuns(runs => {
      const done = new Set(runs.filter(r => ['fetch', 'publish', 'remove'].includes(r.kind) && r.status === 'done').map(r => r.id));
      if (previous && [...done].some(id => !previous?.has(id))) check();
      previous = done;
    });
    return () => { off(); request?.abort(); };
  }, []);
  const [hidden, setHidden] = useState<string[]>([]);
  const visible = items.filter(i => !hidden.includes(i.ref + i.latest));
  if (!visible.length) return null;
  const [first, ...rest] = visible;
  const notice = (i: Update) => <Notice key={i.ref + i.latest} item={i} dismiss={() => setHidden(h => [...h, i.ref + i.latest])} />;
  return <div aria-live="polite">{notice(first)}
    {!!rest.length && <details className="team-more"><summary>다른 패키지 {rest.length}개</summary>{rest.map(notice)}</details>}
  </div>;
}
