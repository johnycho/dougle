import { useEffect, useState, type ReactNode } from 'react';
import { ErrorBox, ListTable, tok, Loading } from '../components/ui';
import { api, type Err } from '../lib/api';
import { sameRepo, when } from '../lib/format';
import { startRun } from '../lib/runs';
import type { Binding } from '../lib/types';
import { focusView } from '../lib/view';
import { FlowGuide, sharingDefaults, useRunOut } from './common';

interface Package {
  project: string; path: string; branch: string; topics: number; exported?: string; format?: string;
  changed?: boolean | null; latest?: string; latest_message?: string; latest_at?: string;
  origin?: string; observed?: string; scope?: string; title?: string; scope_items?: string[]; excluded?: string[];
}
interface Packages { repository: string; default_branch: string; packages: Package[] }

// A package fetched before offers an update only when the team repository changed it since; when that could not
// be checked (GitHub did not answer), it keeps the plain re-fetch.
function PickButton({ linked, p, onPick }: { linked: boolean; p: Package; onPick: () => void }) {
  if (!linked) return <button className="primary" onClick={onPick}>가져오기</button>;
  if (p.changed === false) return null;
  if (p.changed === true) return <button className="primary" title="팀 저장소에서 바뀐 부분만 합칩니다." onClick={onPick}>업데이트</button>;
  return <button title="바뀐 내용이 있는지 확인하지 못했습니다. 다시 가져오면 바뀐 부분만 합칩니다." onClick={onPick}>다시 가져오기</button>;
}

// A package's manifest as a small table: where it came from, when it was observed, what it covers and leaves out.
// Long lists show their first items and fold the rest, so a package with many sources stays short until opened.
const PACKAGE_LIST_SHOWN = 4;
function FoldedList({ items, label }: { items: string[]; label: string }) {
  const li = (list: string[]) => <ul>{list.map((x, i) => <li key={i}>{tok(x)}</li>)}</ul>;
  if (items.length <= PACKAGE_LIST_SHOWN) return li(items);
  return <>{li(items.slice(0, PACKAGE_LIST_SHOWN))}<details><summary>{`${label} ${items.length - PACKAGE_LIST_SHOWN}개 더 보기`}</summary>{li(items.slice(PACKAGE_LIST_SHOWN))}</details></>;
}
export function PackageInfo({ p }: { p: Package }) {
  const rows: [ReactNode, ReactNode][] = [];
  if (p.origin) {
    const url = (p.origin.match(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+/) || [''])[0];
    const rest = url ? p.origin.slice(url.length) : '';
    rows.push(['원본', url ? <><a href={url} target="_blank" rel="noopener noreferrer">{tok(url.replace('https://github.com/', ''))}</a>{tok(rest)}</> : tok(p.origin)]);
  }
  if (p.observed) {
    const [period, ...note] = p.observed.split(' (');
    rows.push(['관찰 기간', <>{tok(period)}{note.length ? <div className="hint">{tok(`(${note.join(' (')}`)}</div> : null}</>]);
  }
  const scope = p.scope_items && p.scope_items.length ? p.scope_items : [p.scope || p.title].filter(Boolean) as string[];
  if (scope.length) rows.push([<>포함 범위{scope.length > 1 ? <>{' '}<span className="hint">{scope.length}</span></> : null}</>, <FoldedList items={scope} label="범위" />]);
  if (p.excluded && p.excluded.length) {
    rows.push([<>제외 <span className="hint">{p.excluded.length}</span></>,
      <details><summary>{`공유하지 않은 항목 ${p.excluded.length}개 보기`}</summary><ul>{p.excluded.map((x, i) => <li key={i}>{tok(x)}</li>)}</ul></details>]);
  }
  return rows.length ? <ListTable className="pkg-info"><tbody>{rows.map(([k, v], i) => <tr key={i}><th>{k}</th><td>{v}</td></tr>)}</tbody></ListTable> : null;
}

export function PageFetch() {
  const [defaults, setDefaults] = useState<{ bindings: Binding[]; repo: string } | null>(null);
  const [repo, setRepo] = useState('');
  const [list, setList] = useState<null | 'busy' | { err: Err } | Packages>(null);
  const out = useRunOut();

  const show = async (target: string) => {
    if (!target) { setList({ err: 'empty_repo' }); return; }
    setList('busy');
    try { setList(await api<Packages>('/api/remote/packages?repo=' + encodeURIComponent(target))); }
    catch (e) { setList({ err: e as Err }); }
  };
  useEffect(() => {
    let live = true;
    sharingDefaults().then(d => {
      if (!live) return;
      setDefaults(d);
      setRepo(d.repo);
      focusView();
      if (d.repo) show(d.repo.trim());
    });
    return () => { live = false; };
  }, []);
  if (!defaults) return <><h1>가져오기</h1><Loading /></>;
  const { bindings } = defaults;

  let packages: ReactNode = null;
  if (list === 'busy') packages = <Loading text="저장소를 확인하는 중입니다…" />;
  else if (list && 'err' in list) packages = <ErrorBox err={list.err} />;
  else if (list && !list.packages.length) {
    packages = <div className="panel"><p className="empty">이 저장소에서 가져올 수 있는 지식 패키지를 찾지 못했습니다. 지식 패키지는 <code>knowledge/&lt;패키지 이름&gt;/manifest.md</code> 형태로 저장소에 있어야 합니다.</p></div>;
  } else if (list) {
    const data = list;
    const pick = (p: Package) => {
      const branch = p.branch !== data.default_branch ? ` (${p.branch} 브랜치)` : '';
      out.start(() => startRun('fetch', `https://${data.repository}${branch} 의 ${p.project} 지식 패키지(${p.path})를 가져와 합쳐 주세요`));
    };
    packages = (
      <div className="panel"><h2 style={{ marginTop: 0 }}>{`가져올 수 있는 지식 패키지 ${data.packages.length}개`}</h2><p className="hint" style={{ marginTop: -4 }}>지식 패키지는 팀 저장소에 공유되는 단위입니다(예: receiving). 저장소 하나에 여러 패키지가 있을 수 있습니다.</p>{data.packages.map((p, i) => {
        const linked = bindings.find(b => sameRepo(b.repository, data.repository) && b.project === p.project);
        return (
          <div className="result" key={i}><div className="row" style={{ justifyContent: 'space-between' }}><div>
            <strong>{p.project}</strong> <span className="chip">{`토픽 ${p.topics}`}</span>
            {p.exported ? <>{' '}<span className="chip">{`공유일 ${p.exported}`}</span></> : null}
            {p.branch !== data.default_branch ? <>{' '}<span className="chip">{`${p.branch} 브랜치`}</span></> : null}
            {linked ? <>{' '}<span className="chip accent" title="이전에 가져온 적이 있습니다. 다시 가져오면 바뀐 부분만 합칩니다.">{linked.merged ? `가져온 적 있음 (${linked.merged.slice(0, 7)})` : '가져온 적 있음'}</span></> : null}
            {linked && p.changed === true ? <>{' '}<span className="chip warn" title={`${p.latest_message || ''}\n${p.latest_at ? when(p.latest_at) : ''}`.trim()}>{`새 변경 있음 (${(p.latest || '').slice(0, 7)})`}</span></> : null}
            {linked && p.changed === false ? <>{' '}<span className="chip ok" title="가져온 뒤 팀 저장소에서 이 지식 패키지가 바뀌지 않았습니다.">최신</span></> : null}
            {p.format && p.format !== 'dougle-knowledge/v1' ? <>{' '}<span className="chip bad">{`지원하지 않는 형식 ${p.format}`}</span></> : null}
          </div><PickButton linked={!!linked} p={p} onPick={() => pick(p)} /></div>
            <PackageInfo p={p} /></div>
        );
      })}<p className="hint">다시 가져오면 내 PC에서 바뀐 내용과 정정은 유지하고, 팀 저장소에서 바뀐 부분만 합칩니다.</p></div>
    );
  }

  return (
    <>
      <h1>가져오기</h1><p className="sub">팀이 공유한 지식을 내 지식에 합칩니다. 내 지식과 정정은 덮어쓰지 않고, 가져온 내용은 재확인 필요로 표시됩니다. 원격 저장소에는 쓰지 않습니다.</p>
      <FlowGuide active="fetch" />
      <form className="panel" id="lookup" onSubmit={ev => { ev.preventDefault(); show(repo.trim()); }}>
        <label htmlFor="fetch-repo" style={{ marginTop: 0 }}>팀 지식 저장소</label>
        <div className="search" style={{ margin: 0 }}><input type="text" id="fetch-repo" name="repo" value={repo} onChange={ev => setRepo(ev.target.value)} placeholder="https://github.com/org/knowledge" /><button>가져올 수 있는 지식 패키지 보기</button></div>
        <p className="hint">GitHub 저장소만 지원합니다. 내 PC의 gh 로그인으로 저장소를 읽기만 합니다.</p></form>
      <div id="packages">{packages}</div>
      {out.node}
    </>
  );
}
