import { Fragment, useEffect, useReducer, useRef, useState } from 'react';
import { api, type Err } from '../lib/api';
import { onRuns, refreshActive, startRun } from '../lib/runs';
import { rootOf, type Run } from '../lib/types';
import { sendOnEnter } from '../lib/view';
import { PlanPicker, type Confirm, type FixHooks, type Plan, type Proposal } from './PlanPicker';
import { RunBox, type RunReport } from './RunBox';
import { ErrorBox, JobState, RunState } from './ui';

export { PlanPicker, type Plan, type PlanItem } from './PlanPicker';

function SimpleConfirm({ confirm }: { confirm: Confirm }) {
  const [errors, setErrors] = useState<Err[]>([]);
  const [busy, setBusy] = useState(false);
  return (
    <div className="panel confirm"><div className="notice warn">위 준비 결과에서 게시될 내용, 제외된 자료, 민감정보 검사 결과를 확인해 주세요.<br />"이 내용으로 게시"를 누르면 같은 세션에서 원격 저장소에 게시합니다.</div>
      <div className="actions"><button className="primary" disabled={busy}
        onClick={() => { setBusy(true); confirm({}, e => { setErrors(l => [...l, e]); setBusy(false); }); }}>이 내용으로 게시</button></div>
      {errors.map((e, i) => <ErrorBox key={i} err={e} />)}
    </div>
  );
}

// Suggested follow-ups by kind and outcome: [button label, instruction, fill]. A `fill` one goes into the input to be
// completed (which item to leave out, how far to narrow) instead of being sent right away.
export type FollowUp = [string, string, boolean?];
export function followUps(run: Pick<Run, 'status' | 'kind' | 'phase'>): FollowUp[] {
  const ended = run.status !== 'done';
  const explain: FollowUp = ['실패 원인 설명', '실패한 원인과 지금 상태, 다음에 할 수 있는 일을 설명해 주세요.'];
  if (run.kind === 'connect') return ended
    ? [['중단된 지점부터 이어서 연결', '중단된 지점부터 이어서 연결해 주세요.'], ['범위를 줄여 재시도', '범위를 줄여 다시 시도해 주세요. 줄일 범위: ', true], explain]
    : [['읽지 못한 부분 이어서 연결', '이번에 읽지 못한 부분을 이어서 연결해 주세요.'], ['범위를 줄여 재시도', '범위를 줄여 다시 시도해 주세요. 줄일 범위: ', true]];
  if (run.kind === 'fetch') return ended
    ? [['중단된 지점부터 이어서 가져오기', '중단된 지점부터 이어서 가져와 주세요.'], explain]
    : [['충돌 항목 설명', '이번에 가져오면서 생긴 충돌과 미해결 항목을 설명해 주세요.']];
  if (run.kind === 'publish' && run.phase === 'fix') return ended ? [explain] : [];
  if (run.kind === 'publish' && run.phase === 'prepare') return ended
    ? [['다시 준비', '같은 범위로 게시 준비를 다시 해 주세요.'], explain]
    : [['이 항목을 제외하고 다시 준비', '다음 항목을 제외하고 게시 준비를 다시 해 주세요: ', true], ['민감정보 검사 결과 설명', '민감정보 검사 결과와 제외한 자료를 자세히 설명해 주세요.']];
  if (run.kind === 'publish') return ended
    ? [['게시 상태 확인', '원격 저장소를 읽기만 해서 이번 게시가 반영됐는지 확인해 주세요.'], ['다시 준비', '같은 범위로 게시 준비를 다시 해 주세요.'], explain]
    : [];
  if (run.kind === 'remove') return ended
    ? [['중단된 지점부터 이어서 정리', '중단 기록과 백업을 확인하고 중단된 지점부터 이어서 정리해 주세요.'], explain]
    : [['남긴 항목 설명', '지우지 않고 남긴 항목과 그 이유를 설명해 주세요.']];
  return ended ? [explain] : [];
}

// Under the last finished run of a job: an instruction box that continues the same Claude session, plus suggestions.
// A publish follow-up runs as another preparation (remote writes blocked); only the confirm button publishes.
function FollowBox({ done, onStart }: { done: Run; onStart: (run: Run) => void }) {
  const quick = followUps(done);
  const publish = done.kind === 'publish';
  const text = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Err[]>([]);
  const send = async (value: string) => {
    if (!value.trim()) return;
    setBusy(true);
    try { onStart(await startRun(done.kind, value, done.session)); }
    catch (e) { setErrors(l => [...l, e as Err]); setBusy(false); }
  };
  return (
    <form className="panel follow" onSubmit={ev => { ev.preventDefault(); send(text.current?.value || ''); }}><label style={{ marginTop: 0 }}>이어서 지시하기</label>
      {quick.length ? <div className="row quick">{quick.map(([label, instruction, fill], i) => (
        <button key={i} type="button" data-q={i} disabled={busy} title={fill ? '입력칸에 채운 뒤 내용을 덧붙여 보내 주세요.' : undefined} onClick={() => {
          if (!fill) return send(instruction);
          if (text.current) { text.current.value = instruction; text.current.focus(); }
        }}>{label}{fill ? ' …' : ''}</button>
      ))}</div> : null}
      <textarea name="text" ref={text} disabled={busy} onKeyDown={sendOnEnter} placeholder="같은 세션에서 이어서 할 일을 적어 주세요. (Enter 전송, Shift+Enter 줄바꿈)" />
      <p className="hint">{publish ? '이어서 지시해도 게시 준비 단계로 실행되어 원격 저장소에는 쓰지 않습니다. 실제 반영은 위의 확인 버튼으로만 합니다.' : '같은 작업의 대화를 이어 갑니다. 앞에서 읽은 내용과 진행 기록을 그대로 씁니다.'}</p>
      <div className="actions"><button className="primary" disabled={busy}>전송</button></div>
      {errors.map((e, i) => <ErrorBox key={i} err={e} />)}
    </form>
  );
}

// A job and its steps (a publish preparation, then its confirmation, and any follow-up instructions), with the
// confirm button under a finished preparation that was not confirmed yet and a follow-up box under the last run.
// `onReady` runs once the job's boxes are on the page; `onDone` hears every run of the job that finishes.
export function Chain({ rootId, onDone, onReady }: { rootId: string; onDone?: (run: Run) => void; onReady?: () => void }) {
  const [, redraw] = useReducer((x: number) => x + 1, 0);
  const [error, setError] = useState<Err | null>(null);
  const s = useRef({
    ids: [] as string[],
    reports: new Map<string, RunReport>(),
    confirm: null as null | { id: string; plan: Plan | null },
    // Proposals by item: the shown comparison's own, then its fix runs' (a later run's proposal replaces an earlier one).
    proposals: {} as Record<string, Proposal>,
    fixErrors: [] as Err[],
    follow: null as Run | null,
    loaded: false,
  }).current;
  const hooks = useRef({ onDone, onReady });
  hooks.current = { onDone, onReady };

  // A fix proposal is a side step: the comparison above it stays, and so does its confirm box.
  const isFix = (id: string) => s.reports.get(id)?.phase === 'fix';
  const mainIndex = () => { for (let i = s.ids.length - 1; i >= 0; i--) if (!isFix(s.ids[i])) return i; return -1; };
  const add = (run: Run) => {
    if (s.ids.includes(run.id)) return;
    if (run.phase !== 'fix') { s.confirm = null; s.proposals = {}; s.fixErrors = []; }
    s.follow = null;
    s.ids.push(run.id);
    s.reports.set(run.id, { status: run.status, pending: run.pending_approvals || 0, asking: run.pending_questions || 0, phase: run.phase });
    redraw();
  };
  const confirmBox = async (done: Run) => {
    if (done.phase !== 'prepare' || done.status !== 'done') return;
    let plan: Plan | null = null;
    try { plan = await api<Plan>(`/api/runs/${done.id}/plan`); } catch (_) { /* no comparison file: confirm the whole report */ }
    if (s.ids[mainIndex()] !== done.id) return;
    // The plan goes right under the preparation; fix runs and the follow-up box come after it. The proposals the
    // preparation made for its held items open at once; one from a later fix run (다시 제안) replaces them.
    s.confirm = { id: done.id, plan };
    plan?.add.forEach(item => {
      if (item.proposal && !s.proposals[item.id]) s.proposals = { ...s.proposals, [item.id]: { ...item.proposal, id: item.id, run: done.id } };
    });
    redraw();
  };
  const loadProposals = async (id: string) => {
    try {
      const data = await api<{ items: Omit<Proposal, 'run'>[] }>(`/api/runs/${id}/fix`);
      const at = s.ids.indexOf(id);
      if (at < mainIndex()) return;
      data.items.forEach(item => {
        const earlier = s.proposals[item.id];
        if (!earlier || s.ids.indexOf(earlier.run) < at) s.proposals = { ...s.proposals, [item.id]: { ...item, run: id } };
      });
    } catch (e) { s.fixErrors = [...s.fixErrors, e as Err]; }
    redraw();
  };
  const finished = (id: string) => (done: Run) => {
    hooks.current.onDone?.(done);
    const at = s.ids.indexOf(id);
    if (done.phase === 'fix') { if (at > mainIndex() && done.status === 'done') loadProposals(id); }
    else if (at === mainIndex()) confirmBox(done);
    if (at === s.ids.length - 1 && done.session && done.status !== 'running') { s.follow = done; redraw(); }
  };

  useEffect(() => {
    let live = true;
    api<Run[]>('/api/runs').then(runs => {
      if (!live) return;
      const chain = runs.filter(r => rootOf(r) === rootId).sort((a, b) => a.created - b.created);
      if (!chain.length) { setError('not_found'); return; }
      chain.forEach(add);
      s.loaded = true;
      redraw();
    }, e => { if (live) setError(e); });
    // A confirmation sent from another tab continues here.
    const off = onRuns(list => {
      if (!s.loaded) return;
      list.filter(r => rootOf(r) === rootId && !s.ids.includes(r.id)).sort((a, b) => a.created - b.created).forEach(add);
    });
    return () => { live = false; off(); };
  }, [rootId]);
  const ready = s.loaded;
  useEffect(() => { if (ready) hooks.current.onReady?.(); }, [ready]);

  if (error) return <ErrorBox err={error} />;
  const confirm = (id: string): Confirm => async (body, onError) => {
    try { const next = await api<Run>(`/api/runs/${id}/confirm`, { body }); refreshActive(); add(next); }
    catch (e) { onError(e as Err); }
  };
  const start = async (path: string, body: object, onError: (e: Err) => void) => {
    try { const next = await api<Run>(path, { body }); refreshActive(); add(next); }
    catch (e) { onError(e as Err); }
  };
  const fixHooks = (id: string): FixHooks => ({
    proposals: s.proposals,
    errors: s.fixErrors,
    busy: s.ids.slice(mainIndex() + 1).some(x => isFix(x) && s.reports.get(x)?.status === 'running'),
    request: (items, again, onError) => start(`/api/runs/${id}/fix`, { items, again }, onError),
    apply: (picks, onError) => start(`/api/runs/${id}/fix/apply`, { picks }, onError),
  });
  // The top state speaks for the whole job (its last run, as in the run list); a block that a later step
  // continued (a publish preparation) shows '이 단계 완료' rather than '완료'.
  const lastId = s.ids[s.ids.length - 1];
  const last = s.reports.get(lastId);
  const c = s.confirm;
  return (
    <div className="chain">
      {s.ids.map((id, i) => {
        const r = s.reports.get(id) as RunReport;
        const stateNode = i === 0 && last
          ? <JobState last={last} />
          : <RunState status={r.status} pending={r.pending} step={id !== lastId && (r.phase === 'prepare' || r.phase === 'fix')} asking={r.asking} />;
        return (
          <Fragment key={id}>
            <RunBox runId={id} stateNode={stateNode} onFinish={finished(id)}
              onReport={rep => { s.reports.set(id, { ...rep, phase: rep.phase ?? r.phase }); redraw(); }} />
            {c && c.id === id ? (c.plan ? <PlanPicker key={c.id} plan={c.plan} confirm={confirm(c.id)} fix={fixHooks(c.id)} /> : <SimpleConfirm confirm={confirm(c.id)} />) : null}
          </Fragment>
        );
      })}
      {s.follow ? <FollowBox key={s.follow.id} done={s.follow} onStart={next => { refreshActive(); add(next); }} /> : null}
    </div>
  );
}
