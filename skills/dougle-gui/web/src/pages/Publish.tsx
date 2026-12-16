import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { sameRepo } from '../lib/format';
import { startRun } from '../lib/runs';
import type { Binding } from '../lib/types';
import { focusView } from '../lib/view';
import { FlowGuide, sharingDefaults, useRunOut } from './common';
import { HintList, Loading } from '../components/ui';

interface Topic { title: string; claims: number; imported?: boolean }

export function PagePublish() {
  const [ready, setReady] = useState<{ bindings: Binding[]; local: Topic[] } | null>(null);
  const [repo, setRepo] = useState('');
  const [scope, setScope] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const out = useRunOut();
  useEffect(() => {
    let live = true;
    (async () => {
      const { bindings, repo: r, project } = await sharingDefaults();
      let topics: Topic[] = [];
      try { topics = await api<Topic[]>('/api/topics'); } catch (_) { /* store may be empty */ }
      if (!live) return;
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
    // The picked topics in the order the list shows them.
    const chosen = local.map(t => t.title).filter(title => picked.includes(title));
    const request = chosen.length
      ? `${target} 의 ${pkg} 지식 패키지에 다음 토픽을 공유해 주세요: ${chosen.join(', ')}`
      : `${target} 에 ${pkg} 지식 패키지를 공유해 주세요`;
    return startRun('publish', request);
  });

  return (
    <>
      <h1>공유하기</h1><p className="sub">내 지식을 팀 저장소의 지식 패키지와 비교해 반영합니다.<br />준비 단계에서 추가·변경할 지식과 원격에서 삭제할 지식을 보여 주고, 고른 항목만 한 번 더 확인한 뒤 반영합니다.</p>
      <FlowGuide active="publish" />
      <form className="panel" id="publish" onSubmit={ev => { ev.preventDefault(); submit(); }}>
        <label htmlFor="publish-repo" style={{ marginTop: 0 }}>대상 저장소</label>
        <input type="text" id="publish-repo" name="repo" value={repo} onChange={ev => setRepo(ev.target.value)} placeholder="https://github.com/org/knowledge" />
        <label htmlFor="publish-scope">공유할 지식 패키지</label>
        <input type="text" id="publish-scope" name="scope" value={scope} onChange={ev => setScope(ev.target.value)} placeholder="지식 패키지 이름 (예: receiving)" />
        <HintList summary="지식 패키지는 팀 저장소에 공유되는 단위입니다(예: receiving). 저장소 하나에 여러 패키지가 있을 수 있습니다." points={['새 이름을 적으면 새 패키지로 올리고, 기존 이름을 적으면 그 패키지에 합칩니다.', '저장소만 적고 패키지 이름을 비워도 내 지식 전체를 올리지는 않습니다.', '준비 단계에서는 원격에 쓰는 명령(git push 등)을 막습니다. 읽기와 쓰기에 모두 쓸 수 있는 gh api 는 실행 전에 승인 카드로 확인합니다.']} />
        <div id="existing">{match ? (
          <div className="notice ok">이 저장소에는 이미 <strong>{match.project}</strong> 지식 패키지가 있습니다. 덮어쓰지 않고 원격 내용과 합쳐 올립니다.
            <ul><li>팀원이 추가한 내용은 그대로 둡니다.</li><li>같은 항목을 양쪽에서 다르게 바꿨으면 둘 다 남기고 충돌로 표시합니다.</li><li>합친 결과가 원격과 같으면 아무것도 올리지 않습니다.</li></ul></div>
        ) : null}</div>
        <label>공유할 토픽 (선택)</label>
        {local.length ? <>
          <HintList summary="내 PC에서 직접 연결한 토픽입니다." points={['고르면 그 토픽만 올리고, 고르지 않으면 패키지 이름에 해당하는 지식을 올립니다.', '이미 공유한 토픽도 여기 보일 수 있습니다. 다시 공유하면 바뀐 부분만 올립니다.']} />
          <div className="picks">{local.map((t, i) => (
            <label className="pick pick-row" key={i}><input type="checkbox" name="topic" value={t.title} checked={picked.includes(t.title)}
              onChange={ev => setPicked(ev.target.checked ? [...picked, t.title] : picked.filter(x => x !== t.title))} /><span className="pick-title">{t.title}</span>{' '}<span className="chip">{`claim ${t.claims}`}</span></label>
          ))}</div>
        </> : <p className="hint" style={{ marginTop: 0 }}>내 PC에서 직접 연결한 토픽이 없습니다. 지금 있는 지식은 모두 팀 저장소에서 가져온 것입니다. <a href="#/connect">연결하기</a>로 자료를 연결하면 여기 표시됩니다.</p>}
        <div className="actions"><button className="primary">게시 준비</button></div></form>
      {out.node}
    </>
  );
}
