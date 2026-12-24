import { useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { api, local, token, type Err } from '../lib/api';
import { clock, duration } from '../lib/format';
import { KIND_LABEL, PHASE_LABEL, STATUS_ICON, STATUS_LABEL } from '../lib/labels';
import { ToolSteps, type ToolEvent } from '../lib/toolSteps';
import { refreshActive } from '../lib/runs';
import type { Run, SendRecord } from '../lib/types';
import { acceptView, Investigation, type AskView } from './Investigation';
import { reviewBody, SlackBar } from './SlackSend';
import { Terminal, type Step } from './Terminal';
import { ConnectorNotice, ErrorBox, Markdown, RunState, RunningIcon, SourceChip } from './ui';

// The events the run stream sends, as far as the box reads them.
interface RunEvent extends ToolEvent {
  seq?: number;
  structured_reply?: boolean;
  review_required?: boolean;
  summary?: string;
  scene?: unknown;
  id?: string;
  status?: string;
  tool?: string;
  reason?: string;
  decision?: string;
  question?: string;
  choices?: string[];
  answer?: string | null;
  turns?: number;
  cost?: number;
  finished?: number;
  denials?: { tool: string; detail: string }[];
}

export interface RunReport { status: string; pending: number; asking: number; phase?: string }

// A question from the skill (the ask_user tool): one button per choice and a free-text answer. The skill waits for it.
function QuestionCard({ runId, event }: { runId: string; event: RunEvent }) {
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Err[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const send = async (text: string) => {
    if (!text.trim()) return;
    setBusy(true);
    try { await api(`/api/runs/${runId}/questions/${event.id}`, { body: { answer: text } }); }
    catch (e) { setErrors(list => [...list, e as Err]); setBusy(false); }
  };
  const choices = event.choices || [];
  return (
    <div className="approval question"><div><strong>{`${STATUS_ICON.asking} 확인이 필요합니다.`}</strong> 선택지를 고르거나 직접 입력하면 이어서 진행합니다. 10분 안에 답하지 않으면 추측해서 진행하지 않고, 작업을 멈춘 뒤 보고합니다.</div>
      <Markdown text={event.question} />
      {choices.length ? <div className="row">{choices.map((c, i) => <button key={i} type="button" data-choice={i} disabled={busy} onClick={() => send(c)}>{c}</button>)}</div> : null}
      <form className="row answer-form" onSubmit={ev => { ev.preventDefault(); send(input.current?.value || ''); }}><input type="text" name="answer" ref={input} placeholder="직접 입력" autoComplete="off" disabled={busy} /><button className="primary" disabled={busy}>전송</button></form>
      {errors.map((e, i) => <ErrorBox key={i} err={e} />)}
    </div>
  );
}

function ApprovalCard({ runId, event }: { runId: string; event: RunEvent }) {
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Err[]>([]);
  const decide = async (decision: string) => {
    setBusy(true);
    try { await api(`/api/runs/${runId}/approvals/${event.id}`, { body: { decision } }); }
    catch (e) { setErrors(list => [...list, e as Err]); setBusy(false); }
  };
  return (
    <div className="approval"><div><strong>권한이 필요한 작업입니다.</strong> 허용하면 이어서 진행하고, 거부하면 이 명령은 건너뜁니다.</div>
      <div className="row" style={{ margin: '6px 0' }}><code>{event.tool}</code></div><pre>{event.detail}</pre>
      <div className="row"><button className="primary" data-d="allow" disabled={busy} onClick={() => decide('allow')}>허용</button><button data-d="allow_always" disabled={busy} onClick={() => decide('allow_always')}>같은 요청은 계속 허용</button><button className="danger" data-d="deny" disabled={busy} onClick={() => decide('deny')}>거부</button></div>
      {errors.map((e, i) => <ErrorBox key={i} err={e} />)}
    </div>
  );
}

// One run: its title and state, the progress line, the step log, open approvals and questions, the answer turns
// and, under a finished ask, the Slack send bar. The run's record and its event stream feed one mutable model that
// every event updates before the box redraws, so handlers always read the latest values.
// `stateNode` replaces the box's own state line when it is part of a job with several steps; `onReport` tells the job
// the box's status, phase, open approvals and open questions.
interface RunBoxProps {
  runId: string;
  view?: AskView;
  onFinish?: (run: Run) => void;
  onReport?: (report: RunReport) => void;
  stateNode?: ReactNode;
  showPrompt?: boolean;
}

export function RunBox(props: RunBoxProps) {
  return <RunStream key={props.runId} {...props} />;
}

function RunStream({ runId, view, onFinish, onReport, stateNode, showPrompt = true }: RunBoxProps) {
  const [, redraw] = useReducer((x: number) => x + 1, 0);
  const now0 = Date.now() / 1000;
  const m = useRef({
    run: null as Run | null,
    status: 'running', created: now0, finished: null as number | null, last: now0,
    steps: [] as Step[], approvals: [] as RunEvent[], questions: [] as RunEvent[], connectors: [] as RunEvent[],
    denials: null as RunEvent['denials'] | null,
    // A run can go on for several turns (a background task starts new ones), so each finished turn's answer stays
    // as its own block and the turn in progress shows its latest text below them.
    turns: [] as { text: string; at?: number }[], live: null as { text: string; at?: number } | null, meta: '', review: false,
    answerErrors: [] as Err[], endNotice: '', cancelDisabled: false,
    // A finished ask can be sent to Slack; what was sent (from the run record and its events) shows under the answer.
    sends: [] as SendRecord[], seenSends: new Set<string>(), slackKey: 0,
    scrollSteps: false,
    // The state and progress lines stay empty until the record or a first approval or question says something.
    reported: false, statusSet: false,
  }).current;
  const boxRef = useRef<HTMLDivElement>(null);
  const stepsRef = useRef<HTMLDivElement>(null);
  const props = useRef({ onFinish, onReport });
  props.current = { onFinish, onReport };

  const report = () => {
    m.reported = true;
    const r: RunReport = { status: m.status, pending: m.approvals.length, asking: m.questions.length };
    if (m.run) r.phase = m.run.phase;
    props.current.onReport?.(r);
  };
  const addSend = (e: SendRecord) => {
    const key = `${e.kind}:${e.delivery_id}:${e.at}`;
    if (!m.seenSends.has(key)) { m.seenSends.add(key); m.sends.push(e); }
  };
  const refreshSends = () => api<Run>(`/api/runs/${runId}`).then(run => { (run.sends || []).forEach(addSend); m.slackKey++; redraw(); }).catch(() => {});
  // A new answer turn clears the errors of the last one. The answer grows with the page; only the terminal scrolls.
  const answerChanged = () => { m.answerErrors = []; };
  const setStatus = (status: string) => {
    m.status = status;
    m.statusSet = true;
    report();
    redraw();
  };

  useEffect(() => {
    let closed = false;
    api<Run>(`/api/runs/${runId}`).then(run => {
      if (closed) return;
      m.run = run;
      (run.sends || []).forEach(addSend);
      m.created = run.created;
      m.finished = run.finished ?? null;
      m.last = run.last_activity || run.created;
      setStatus(run.status);
    }).catch(() => {});

    const params = new URLSearchParams();
    if (token()) params.set('token', token());
    if (view) params.set('view', '1');
    const source = new EventSource(local(`/api/runs/${runId}/events`) + (params.size ? '?' + params : ''));
    const tools = new ToolSteps();
    // Reconnecting EventSource receives the log from the beginning. The SSE
    // sequence identifies an event, independently of a tool's call number.
    const seen = new Set<number>();
    let at: number | undefined;
    const step = (s: Step) => { m.steps.push({ at, ...s }); };
    source.onmessage = ev => {
      if (closed) return;
      const event: RunEvent = JSON.parse(ev.data);
      if (event.kind !== 'view' && event.seq && Number.isSafeInteger(event.seq) && event.seq > 0) {
        if (seen.has(event.seq)) return;
        seen.add(event.seq);
      }
      at = event.at;
      m.last = Date.now() / 1000;
      if (event.kind === 'view' && view) acceptView(view, event.scene);
      else if (event.kind === 'tool' || event.kind === 'tool_error' || event.kind === 'stderr') tools.record(event, m.steps);
      else if (event.kind === 'connector_needed') m.connectors.push(event);
      else if (event.kind === 'approval') { m.approvals.push(event); report(); refreshActive(); }
      else if (event.kind === 'approval_done') {
        // A decided card is replaced by one line in the step log.
        const card = m.approvals.find(c => c.id === event.id);
        // A live approval card can contain private inputs. Use the server's
        // public description for the permanent log and never copy raw inputs to a tooltip.
        const useSummary = card?.summary !== undefined || card?.structured_reply || event.structured_reply;
        const target = useSummary ? card?.summary : `${card?.tool || ''} ${card?.detail || ''}`;
        m.approvals = m.approvals.filter(c => c.id !== event.id);
        const result = event.reason === 'auto' ? '자동 허용'
          : event.reason === 'timeout' ? '거부 (10분 동안 응답 없음)'
          : event.reason === 'run_ended' ? '거부 (작업 종료)'
          : ({ allow: '허용', allow_always: '허용 (같은 요청 계속 허용)', deny: '거부' } as Record<string, string>)[event.decision || ''] || event.decision;
        step({ kind: event.decision === 'deny' || !event.decision ? 'skip' : 'ok', tag: '승인', title: useSummary ? '' : card?.detail || '',
          text: target ? `${target} → ${result}` : (result || '처리 종료') });
        report(); refreshActive();
      }
      else if (event.kind === 'question') { m.questions.push(event); report(); refreshActive(); }
      else if (event.kind === 'question_done') {
        // An answered (or unanswered) question is replaced by one line in the step log.
        const card = m.questions.find(c => c.id === event.id);
        const question = event.structured_reply ? '' : card?.question || '';
        m.questions = m.questions.filter(c => c.id !== event.id);
        const result = event.answer != null ? `답: ${event.answer}`
          : event.reason === 'timeout' ? '답하지 않음 (10분 동안 응답 없음)' : '답하지 않음 (작업 종료)';
        step({ kind: event.answer != null ? 'ok' : 'skip', tag: '질문', title: question, text: event.structured_reply ? (event.answer != null ? '답변을 받았습니다.' : '응답 없음') : `${question} → ${result}` });
        report(); refreshActive();
      }
      else if (event.kind === 'approval_blocked') step({ kind: 'err', tag: '거부', text: `매거진 작업에서 허용하지 않는 도구: ${event.tool} ${event.detail}` });
      else if (event.kind === 'approval_auto') step({ kind: 'ok', tag: '자동 허용', text: `(${event.reason === 'auto' ? '승인 묻지 않기' : '이전에 계속 허용함'}) ${[event.tool, event.detail].filter(Boolean).join(' ')}` });
      else if (event.kind === 'text') { answerChanged(); m.live = { text: event.text || '', at: event.at }; }
      else if (event.kind === 'slack_send' || event.kind === 'slack_send_uncertain') addSend(event as SendRecord);
      else if (event.kind === 'result') {
        answerChanged();
        const original = event.text || (m.live && m.live.text) || '';
        const text = event.structured_reply || event.review_required ? reviewBody(original) : original;
        m.review = !!event.review_required || original !== text;
        if (text) m.turns.push({ text, at: event.at || (m.live ? m.live.at : undefined) });
        m.live = null;
        const meta: string[] = [];
        if (event.turns) meta.push(`${event.turns}턴`);
        if (typeof event.cost === 'number') meta.push(`약 $${event.cost.toFixed(3)}`);
        m.meta = meta.join(', ');
        if (!event.structured_reply && event.denials?.length) m.denials = event.denials;
      } else if (event.kind === 'exit') {
        tools.finish();
        if (event.finished) m.finished = event.finished;
        const status = event.status || '';
        m.status = status;
        m.statusSet = true;
        step({ kind: status === 'done' ? 'done' : 'err', tag: event.structured_reply ? '답변 작성' : '종료', text: STATUS_LABEL[status] || status });
        report();
        if (document.hidden) document.title = `${STATUS_ICON[status] || `(${STATUS_LABEL[status] || status})`} Dougle`;
        const shown = m.turns.length || (m.live && m.live.text.trim()) || m.meta || m.answerErrors.length;
        if (status !== 'done' && !shown) m.endNotice = `작업이 ${STATUS_LABEL[status] || status} 상태로 끝났습니다. 진행 과정을 확인해 주세요.`;
      }
      m.scrollSteps = true;
      redraw();
    };
    source.addEventListener('end', () => {
      if (closed) return;
      source.close();
      tools.finish();
      redraw();
      refreshActive();
      api<Run>(`/api/runs/${runId}`).then(run => { if (!closed) props.current.onFinish?.(run); }).catch(() => {});
    });
    return () => { closed = true; source.close(); };
  }, [runId]);

  // Progress line: running (elapsed, last activity, waiting for approval) or finished (duration). The elapsed time
  // moves every second while the run works.
  const running = m.status === 'running';
  useEffect(() => {
    if (!running) return;
    const ticker = setInterval(redraw, 1000);
    return () => clearInterval(ticker);
  }, [running]);

  useLayoutEffect(() => {
    if (m.scrollSteps && stepsRef.current) { stepsRef.current.scrollTop = stepsRef.current.scrollHeight; m.scrollSteps = false; }
  });

  const run = m.run;
  const nowSec = Date.now() / 1000;
  const waiting = m.approvals.length > 0;
  const asking = m.questions.length > 0;
  let progress: ReactNode;
  let progressClass = `progress ${m.status}`;
  if (running) {
    progressClass = 'progress running';
    const times = [`${duration(nowSec - m.created)} 경과`, `마지막 활동 ${duration(nowSec - m.last)} 전`].join(', ');
    progress = waiting ? <><strong>{`${STATUS_ICON.waiting} 승인을 기다리는 중입니다.`}</strong> 아래 카드에서 허용이나 거부를 눌러 주세요. (<span className="times">{times}</span>)</>
      : asking ? <><strong>{`${STATUS_ICON.asking} 답변을 기다리는 중입니다.`}</strong> 아래 카드에서 고르거나 직접 입력해 주세요. (<span className="times">{times}</span>)</>
      : <><strong><RunningIcon /> 진행 중입니다.</strong> <span className="times">{times}</span></>;
  } else {
    const took = m.finished ? `, ${duration(m.finished - m.created)} 걸림` : '';
    // A preparation is never the end of a publish; the job's state is in the head of its first box.
    const isStep = (run?.phase === 'prepare' || run?.phase === 'fix') && m.status === 'done';
    const label = isStep ? STATUS_LABEL.step : ({ done: '완료했습니다', failed: '실패했습니다', cancelled: '취소했습니다',
      interrupted: 'GUI 가 재시작되면서 중단됐습니다' } as Record<string, string>)[m.status] || m.status;
    const icon = STATUS_ICON[isStep ? 'step' : m.status];
    progress = <><strong>{`${icon ? icon + ' ' : ''}${label}`}</strong>{took}</>;
  }

  // A publish confirmation repeats the first step's input, so it shows only its step name; a follow-up question or
  // instruction shows itself.
  let title: ReactNode = null;
  if (run && showPrompt) {
    const label = <strong>{`${KIND_LABEL[run.kind] || run.kind}${PHASE_LABEL[run.phase] || ''}`}</strong>;
    title = run.phase === 'confirm' ? label
      : <>{label}{run.parent && run.kind !== 'ask' && run.phase !== 'fix' ? <>{' '}<span className="chip">이어서 지시</span></> : null}<SourceChip run={run} />{`: ${run.title}`}</>;
  }

  const many = m.turns.length + (m.live ? 1 : 0) > 1;
  const block = (text: string, at: number | undefined, cls: string, key: string) => (
    <div className={`turn${cls}`} key={key}>{many && at ? <div className="turn-at">{clock(at)}</div> : null}<Markdown text={text} /></div>
  );
  const last = m.turns[m.turns.length - 1];
  // The Slack message written from an answer is sent from the answer itself, not from its own step.
  const slackShown = !!run && run.kind === 'ask' && run.phase !== 'compose' && run.phase !== 'send' && m.status === 'done' && !!last && !!last.text;

  return (
    <div className="run" ref={boxRef}>
      <div className="head"><div className="title">{title}</div><div className="row"><span className="state">{stateNode !== undefined ? stateNode : m.reported ? <RunState status={m.status} pending={m.approvals.length} asking={m.questions.length} /> : null}</span><button className="danger cancel" hidden={!(m.statusSet && running)} disabled={m.cancelDisabled} onClick={async () => {
        m.cancelDisabled = true;
        redraw();
        try { await api(`/api/runs/${runId}/cancel`, { body: {} }); } catch (e) { m.answerErrors.push(e as Err); redraw(); }
      }}>취소</button></div></div>
      <div className={m.reported ? progressClass : 'progress'}>{m.reported ? progress : null}</div>
      <Terminal steps={m.steps} logRef={stepsRef} />
      <div className="connectors">{m.connectors.map((e, i) => <ConnectorNotice key={i} event={e} />)}</div>
      <div className="approvals">{m.approvals.map(e => <ApprovalCard key={e.id} runId={runId} event={e} />)}</div>
      <div className="questions">{m.questions.map(e => <QuestionCard key={e.id} runId={runId} event={e} />)}</div>
      <div className="denials">{m.denials ? (
        <div className="notice warn">실행하지 못한 도구가 있습니다. 다음 중 하나에 해당합니다.<ul className="hint-list"><li>승인 카드에서 거부했습니다.</li><li>공유 준비 단계라서 원격에 쓰는 명령을 막았습니다.</li><li>허용 목록에 없는 도구입니다.</li></ul>자주 쓰는 도구는 <code>dougle-gui --allow-tool &lt;규칙&gt;</code> 으로 미리 허용할 수 있습니다.<ul>{m.denials.map((d, i) => <li key={i}><code>{d.tool}</code>{` ${d.detail}`}</li>)}</ul></div>
      ) : null}</div>
      {m.review || run?.review_required ? <p className="notice warn" role="status">확인 필요 · 본인 검토용 문안입니다.</p> : null}
      <div className="answer">
        {m.endNotice && !m.turns.length && !m.live ? <div className="notice bad">{m.endNotice}</div> : <>
          {m.turns.map((t, i) => block(t.text, t.at, '', `t${i}`))}
          {m.live ? block(m.live.text, m.live.at, ' live', 'live') : null}
          {m.meta ? <p className="hint">{m.meta}</p> : null}
          {m.answerErrors.map((e, i) => <ErrorBox key={`e${i}`} err={e} />)}
        </>}
      </div>
      {view && <Investigation view={view} />}
      <div className="slack-send">{slackShown ? <SlackBar review={m.review || run?.review_required} snapshot={view?.latest} key={m.slackKey} runId={runId} sends={() => m.sends} answerText={last.text} onRefresh={refreshSends} /> : null}</div>
    </div>
  );
}
