import { useRef, useState } from 'react';
import { Chain } from '../components/Chain';
import { ErrorBox } from '../components/ui';
import { api, type Err } from '../lib/api';
import { rootOf, type Binding, type Run } from '../lib/types';

// The output box under a page's form: the job a submit started, or the error
// that kept it from starting. Every start draws the job anew.
export function useRunOut(onDone?: (run: Run) => void) {
  const [out, setOut] = useState<{ root: string; seq: number } | { err: Err; seq: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const node = (
    <div id="out" ref={ref}>{out === null ? null : 'err' in out ? <ErrorBox err={out.err} />
      : <Chain key={`${out.root}:${out.seq}`} rootId={out.root} onDone={onDone} />}</div>
  );
  const show = (root: string) => setOut({ root, seq: ++seq.current });
  const fail = (err: Err) => setOut({ err, seq: ++seq.current });
  const start = async (begin: () => Promise<Run>) => {
    try { show(rootOf(await begin())); } catch (e) { fail(e as Err); }
  };
  return { node, start, show, fail, clear: () => setOut(null) };
}

// An arrow of the flow: sideways on a wide screen, up or down where the flow stands upright (a phone).
const Arrow = ({ wide, narrow }: { wide: string; narrow: string }) => (
  <span className="arrow" aria-hidden="true"><span className="wide">{wide}</span><span className="narrow">{narrow}</span></span>
);

// How connect, publish and fetch move knowledge; the current step is highlighted.
export function FlowGuide({ active }: { active: string }) {
  const edge = (kind: string, label: string, back = false) => (
    <div className={`edge${kind === active ? ' on' : ''}`}>
      {back ? <><Arrow wide="←" narrow="↑" /> {label}</> : <>{label} <Arrow wide="→" narrow="↓" /></>}
    </div>
  );
  return (
    <div className="flow" aria-label="지식이 오가는 흐름">
      <div className="node"><b>원본 자료</b><small>코드, 문서, DB 등</small></div>
      {edge('connect', '연결하기')}
      <div className="node"><b>내 지식</b><small>내 PC에만 저장</small></div>
      <div className="edges">{edge('publish', '공유하기')}{edge('fetch', '가져오기', true)}</div>
      <div className="node"><b>팀 지식 저장소</b><small>GitHub, 팀원과 함께 사용</small></div>
    </div>
  );
}

// Default repository and package from the first sharing binding, if any.
export async function sharingDefaults(): Promise<{ bindings: Binding[]; repo: string; project: string }> {
  let bindings: Binding[] = [];
  try { bindings = (await api('/api/overview')).bindings || []; } catch (_) { /* store may be empty */ }
  const b = bindings[0];
  return { bindings, repo: b ? 'https://' + b.repository : '', project: b ? b.project : '' };
}
