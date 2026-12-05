import { Fragment, useEffect, useRef, useState } from 'react';
import { RunBox } from '../components/RunBox';
import { ErrorBox } from '../components/ui';
import type { Err } from '../lib/api';
import { followBottom, startRun } from '../lib/runs';
import { sendOnEnter, useFocusView } from '../lib/view';

// Ask keeps one conversation per tab: follow-ups resume the same Claude session.
export const thread: { session: string | null; items: { q: string; run: string; live?: boolean }[] } = { session: null, items: [] };

export function PageAsk({ params }: { params: URLSearchParams }) {
  const [items, setItems] = useState(() => thread.items.map(i => ({ ...i, live: false })));
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Err[]>([]);
  const [q, setQ] = useState(params.get('q') || '');
  const box = useRef<HTMLDivElement>(null);
  const toBottom = useRef<() => void>(() => {});
  useFocusView();
  useEffect(() => { if (box.current) toBottom.current = followBottom(box.current); }, []);
  const lastLive = items.length && items[items.length - 1].live;
  useEffect(() => { if (lastLive) toBottom.current(); }, [items.length]);

  const submit = async () => {
    const text = q.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      const run = await startRun('ask', text, thread.session);
      thread.items.push({ q: text, run: run.id });
      setQ('');
      setItems(list => [...list, { q: text, run: run.id, live: true }]);
    } catch (e) {
      setErrors(l => [...l, e as Err]);
      setBusy(false);
    }
  };
  return (
    <>
      <h1>질문하기</h1><p className="sub">연결한 지식과 원본을 근거로 답합니다. 이어서 질문하면 같은 대화로 이어집니다.</p>
      <div className="thread" id="thread" ref={box}>{items.map(item => (
        <Fragment key={item.run}>
          <div className="msg q">{item.q}</div>
          <div className="msg"><RunBox runId={item.run} showPrompt={false} onFinish={run => {
            if (run.session) thread.session = run.session;
            // A question asked on this visit frees the form when its answer is done.
            if (item.live) setBusy(false);
          }} /></div>
        </Fragment>
      ))}</div>
      <form id="ask" className="panel" onSubmit={ev => { ev.preventDefault(); submit(); }}><textarea name="q" value={q} onChange={ev => setQ(ev.target.value)} onKeyDown={sendOnEnter} placeholder="예: 회송/폐기 배치는 어떤 조건으로 대상을 뽑나요? (Enter 보내기, Shift+Enter 줄바꿈)"></textarea>
        <div className="row" style={{ justifyContent: 'space-between', marginTop: 8 }}><button type="button" id="reset" onClick={() => { thread.session = null; thread.items = []; setItems([]); }}>새 대화</button><button className="primary" disabled={busy}>질문하기</button></div>
        {errors.map((e, i) => <ErrorBox key={i} err={e} />)}
      </form>
    </>
  );
}
