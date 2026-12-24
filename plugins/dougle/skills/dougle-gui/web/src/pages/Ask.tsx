import { Fragment, useState } from 'react';
import { RunBox } from '../components/RunBox';
import { ErrorBox } from '../components/ui';
import type { Err } from '../lib/api';
import { startRun } from '../lib/runs';
import { sendOnEnter, useFocusView } from '../lib/view';

// Ask keeps one conversation per tab: follow-ups resume the same agent session.
type Mode = 'ask' | 'feedback';
// This only controls queueing in the form. The server verifies the full instruction and Slack origin.
const ownDm = /^아래 Slack 문의 글에 답할 내용을 조사한 뒤, 원문 글 작성자에게 Slack에서 답할 답변을 만들어 Slack DM으로 나에게 보내 주세요\.[ \n]- 원문: https:\/\/[a-z0-9-]+\.slack\.com\/archives\/([CGD][A-Z0-9]{6,30})\/p(\d{10})(\d{6})(?:\?\S+)? \(channel_id \1, ts \2\.\3\)\.$/;
export const thread: { session: string | null; items: { q: string; run: string; mode?: Mode; view?: { latest?: unknown }; live?: boolean }[] } = { session: null, items: [] };

export function PageAsk({ params }: { params: URLSearchParams }) {
  const [items, setItems] = useState(() => thread.items.map(i => ({ ...i, live: false })));
  const [running, setRunning] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const busy = running || waiting > 0;
  const [errors, setErrors] = useState<Err[]>([]);
  const [q, setQ] = useState(params.get('q') || '');
  const [mode, setMode] = useState<Mode>('ask');
  const [offer, setOffer] = useState<string | null>(null);
  const [session, setSession] = useState(thread.session);
  const independent = mode === 'ask' && ownDm.test(q.trim());
  useFocusView();

  const submit = async (decision?: '함께 수정' | '이번 답변만') => {
    const text = decision || q.trim();
    if (!text || (busy && !independent) || (decision && (offer !== thread.items.at(-1)?.run || !session || q.trim()))) return;
    const intent = decision ? 'ask' : mode;
    const input = decision === '함께 수정' ? '함께 수정합니다. 방금 검토한 정정안의 확인된 항목만 재검증 후 개인 지식에 반영해 주세요. 범위나 근거가 바뀌면 다시 확인해 주세요.'
      : decision ? '이번 답변만 적용하고 정정안을 취소해 주세요. 지식과 질문 이력은 변경하지 마세요.'
      : intent === 'feedback' ? `직전 답변 정정 제안입니다. 근거와 영향 범위를 확인하고 저장 전에 정정안을 보여 주세요.\n${text}`
      : text;
    setWaiting(n => n + 1);
    if (independent) setQ('');
    try {
      const run = await startRun('ask', input, independent ? null : session);
      setRunning(true);
      const item = { q: text, mode: intent, run: run.id, view: {} };
      setMode('ask'); setOffer(null);
      thread.items.push(item);
      if (!independent) setQ('');
      setItems(list => [...list, { ...item, live: true }]);
    } catch (e) {
      setErrors(l => [...l, e as Err]);
    } finally {
      setWaiting(n => n - 1);
    }
  };
  return (
    <>
      <h1>질문하기</h1><p className="sub">연결한 지식과 원본을 근거로 답합니다. 이어서 질문하면 같은 대화로 이어집니다.</p>
      <div className="thread" id="thread">{items.map(item => (
        <Fragment key={item.run}>
          <div className="msg q">{item.q}</div>
          <div className="msg"><RunBox runId={item.run} view={item.view} showPrompt={false} onFinish={run => {
            if (thread.items.at(-1)?.run !== item.run) return;
            thread.session = run.session || null;
            setSession(thread.session);
            if (item.mode === 'feedback' && run.status === 'done' && run.session &&
                run.result?.includes('함께 수정') && run.result.includes('이번 답변만')) setOffer(item.run);
            // A question asked on this visit frees the form when its answer is done.
            if (item.live) setRunning(false);
          }} /></div>
        </Fragment>
      ))}</div>
      <form id="ask" className="panel" onSubmit={ev => { ev.preventDefault(); submit(); }}>
        {offer && session && !q.trim() && !busy && <div className="notice warn">
          확인한 정정안을 개인 지식에 반영할까요?
          <div className="actions"><button type="button" onClick={() => submit('이번 답변만')}>이번 답변만</button>
            <button type="button" className="primary" onClick={() => submit('함께 수정')}>함께 수정</button></div>
        </div>}
        {session && <div className="row ask-modes">
          <button type="button" className="mini" disabled={busy} aria-pressed={mode === 'feedback'}
            onClick={() => setMode(mode === 'feedback' ? 'ask' : 'feedback')}>답변 정정</button>
        </div>}
        <textarea name="q" value={q} onChange={ev => setQ(ev.target.value)} onKeyDown={sendOnEnter} placeholder={mode === 'feedback' ? '직전 답변에서 잘못된 부분과 근거를 알려 주세요.'
          : '예: 회송/폐기 배치는 어떤 조건으로 대상을 뽑나요? (Enter 전송, Shift+Enter 줄바꿈)'}></textarea>
        <div className="actions"><button type="button" id="reset" disabled={busy} onClick={() => { setMode('ask'); setOffer(null); setSession(null); thread.session = null; thread.items = []; setItems([]); }}>새 대화</button><button className="primary" disabled={busy && !independent}>질문하기</button></div>
        {waiting > 0 && <p role="status">질문 {waiting}건이 실행을 기다리고 있습니다.</p>}
        {errors.map((e, i) => <ErrorBox key={i} err={e} />)}
      </form>
    </>
  );
}
