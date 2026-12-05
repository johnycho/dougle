import { Fragment, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { api, type Err } from '../lib/api';
import { onRuns, refreshActive, startRun } from '../lib/runs';
import { rootOf, type Run } from '../lib/types';
import { sendOnEnter } from '../lib/view';
import { RunBox, type RunReport } from './RunBox';
import { ErrorBox, JobState, RunState } from './ui';

// The comparison a publish preparation made with the remote package: what goes up or changes and what leaves it,
// each item picked one by one or a whole group at once. Remote knowledge not fetched yet is only counted, never
// offered for deletion. Publishing asks once more with the exact picked list.
const PLAN_CHANGE: Record<string, string> = { new: '새 항목', changed: '바뀜', conflict: '충돌(양쪽 모두 올림)' };
export interface PlanItem { id: string; kind?: string; change?: string; statement: string; reason?: string }
export interface Plan {
  repository?: string; branch?: string; package?: string; remote_commit?: string;
  add: PlanItem[]; remove: PlanItem[]; kept: PlanItem[]; remote_new?: number;
}
type Group = 'add' | 'remove';
type Confirm = (body: object, onError: (e: Err) => void) => Promise<void>;
const GROUPS: [Group, string, string][] = [
  ['add', '올리거나 바꿀 지식', '내 PC에만 있거나 원격과 달라진 지식입니다.'],
  ['remove', '원격에서 지울 지식', '정리하기로 지운 소스와 그 지식 중 팀 저장소에 남아 있는 것입니다.'],
];

// A group's header box selects all of it and shows a partial selection as indeterminate.
function AllBox({ on, total, onChange, group }: { on: number; total: number; onChange: (checked: boolean) => void; group: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (ref.current) ref.current.indeterminate = on > 0 && on < total; });
  return <input type="checkbox" ref={ref} data-all={group} checked={on > 0 && on === total} onChange={ev => onChange(ev.target.checked)} />;
}

export function PlanPicker({ plan, confirm }: { plan: Plan; confirm: Confirm }) {
  const [picked, setPicked] = useState<Record<Group, Set<string>>>(() => ({
    add: new Set(plan.add.map(i => i.id)), remove: new Set(plan.remove.map(i => i.id)),
  }));
  // The last look before the write: the exact picked items, and that unpicked ones stay as they are on both sides.
  const [review, setReview] = useState<{ add: string[]; remove: string[]; seq: number } | null>(null);
  const [errors, setErrors] = useState<Err[]>([]);
  const [going, setGoing] = useState(false);
  const reviewRef = useRef<HTMLDivElement>(null);
  const change = (next: Record<Group, Set<string>>) => { setPicked(next); setReview(null); setErrors([]); setGoing(false); };
  const toggle = (group: Group, id: string, on: boolean) => {
    const set = new Set(picked[group]);
    if (on) set.add(id); else set.delete(id);
    change({ ...picked, [group]: set });
  };
  const order = (group: Group) => plan[group].filter(i => picked[group].has(i.id)).map(i => i.id);
  const up = picked.add.size;
  const down = picked.remove.size;
  useEffect(() => { if (review) reviewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [review?.seq]);

  const target = [plan.repository, plan.branch, plan.package].filter(Boolean).join(' · ');
  const section = ([group, title, hint]: [Group, string, string]) => plan[group].length ? (
    <Fragment key={group}>
      <h3><label className="pick"><AllBox group={group} on={picked[group].size} total={plan[group].length}
        onChange={on => change({ ...picked, [group]: on ? new Set(plan[group].map(i => i.id)) : new Set<string>() })} />{` ${title} `}<span className="chip" data-count={group}>{`${picked[group].size}/${plan[group].length}`}</span></label></h3>
      <p className="hint" style={{ marginTop: 0 }}>{hint}</p>
      <div className="picks">{plan[group].map(item => (
        <label key={item.id} className="pick plan-item"><input type="checkbox" name={group} value={item.id} checked={picked[group].has(item.id)} onChange={ev => toggle(group, item.id, ev.target.checked)} />
          <code>{item.id}</code>{item.kind === 'source' ? <>{' '}<span className="chip">소스</span></> : null} <span className="msg">{item.statement}</span>
          {group === 'add' || item.reason ? <span className="hint">{group === 'add' ? PLAN_CHANGE[item.change || ''] || '' : item.reason}</span> : null}</label>
      ))}</div>
    </Fragment>
  ) : null;
  const list = (group: Group, verb: string, ids: string[]) => {
    const items = plan[group].filter(item => ids.includes(item.id));
    return items.length ? <><h3>{`${verb} ${items.length}개`}</h3><ul>{items.map(item => <li key={item.id}><code>{item.id}</code>{` ${item.statement}`}</li>)}</ul></> : null;
  };

  return (
    <div className="panel confirm plan"><h2 style={{ marginTop: 0 }}>원격과 비교한 결과</h2>
      {target ? <p className="hint" style={{ marginTop: 0 }}>{target}{plan.remote_commit ? <>{' · 원격 '}<code>{plan.remote_commit.slice(0, 12)}</code></> : null}</p> : null}
      {plan.add.length || plan.remove.length ? GROUPS.map(section) : <p className="empty">원격과 다른 점이 없습니다. 올릴 것이 없습니다.</p>}
      {plan.kept.length ? <details><summary>{`지울 수 없어 남는 지식 ${plan.kept.length}개`}</summary><ul>{plan.kept.map(item => <li key={item.id}><code>{item.id}</code>{` ${item.statement} `}<span className="hint">{item.reason}</span></li>)}</ul></details> : null}
      {plan.remote_new ? <div className="notice ok">{`원격에 아직 가져오지 않은 지식이 ${plan.remote_new}개 있습니다. 게시해도 그대로 남으며, `}<a href="#/fetch">가져오기</a>로 받을 수 있습니다.</div> : null}
      <div className="row" style={{ justifyContent: 'flex-end' }}><span className="hint" data-picked="" style={{ marginRight: 'auto' }}>{`올림 ${up}개 · 삭제 ${down}개 선택`}</span><button className="primary" data-review="" disabled={!(up || down)}
        onClick={() => { setErrors([]); setGoing(false); setReview({ add: order('add'), remove: order('remove'), seq: (review?.seq || 0) + 1 }); }}>반영하기</button></div>
      <div data-review-box="" ref={reviewRef}>{review ? <>
        <div className="notice warn">아래 내용을 팀 저장소에 반영합니다. 고르지 않은 항목은 내 PC와 원격 모두 그대로 둡니다.{review.remove.length ? ' 지운 지식은 팀원이 다음에 가져오기를 하면 팀원의 더글에서도 빠집니다.' : ''}</div>
        {list('add', '올림', review.add)}{list('remove', '삭제', review.remove)}
        <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" data-cancel="" onClick={() => setReview(null)}>취소</button><button type="button" className="primary" data-go="" disabled={going}
          onClick={() => { setGoing(true); confirm({ selection: { add: review.add, remove: review.remove } }, e => { setErrors(l => [...l, e]); setGoing(false); }); }}>이대로 반영</button></div>
        {errors.map((e, i) => <ErrorBox key={i} err={e} />)}
      </> : null}</div>
    </div>
  );
}

function SimpleConfirm({ confirm }: { confirm: Confirm }) {
  const [errors, setErrors] = useState<Err[]>([]);
  const [busy, setBusy] = useState(false);
  return (
    <div className="panel confirm"><div className="notice warn">위 준비 결과에서 올라갈 내용, 제외된 자료, 민감정보 검사 결과를 확인해 주세요. 확인을 누르면 같은 세션에서 원격 저장소에 올립니다.</div>
      <div className="row" style={{ justifyContent: 'flex-end' }}><button className="primary" disabled={busy}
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
    ? [['중단된 지점부터 이어서 연결', '중단된 지점부터 이어서 연결해 주세요.'], ['범위를 줄여 다시 시도', '범위를 줄여 다시 시도해 주세요. 줄일 범위: ', true], explain]
    : [['읽지 못한 부분 이어서 연결', '이번에 읽지 못한 부분을 이어서 연결해 주세요.'], ['범위를 줄여 다시 시도', '범위를 줄여 다시 시도해 주세요. 줄일 범위: ', true]];
  if (run.kind === 'fetch') return ended
    ? [['중단된 지점부터 이어서 가져오기', '중단된 지점부터 이어서 가져와 주세요.'], explain]
    : [['충돌 항목 설명', '이번에 가져오면서 생긴 충돌과 미해결 항목을 설명해 주세요.']];
  if (run.kind === 'publish' && run.phase === 'prepare') return ended
    ? [['다시 준비', '같은 범위로 게시 준비를 다시 해 주세요.'], explain]
    : [['이 항목을 빼고 다시 준비', '다음 항목을 빼고 게시 준비를 다시 해 주세요: ', true], ['민감정보 검사 결과 설명', '민감정보 검사 결과와 제외한 자료를 자세히 설명해 주세요.']];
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
      <textarea name="text" ref={text} disabled={busy} onKeyDown={sendOnEnter} placeholder="같은 세션에서 이어서 할 일을 적어 주세요. (Enter 보내기, Shift+Enter 줄바꿈)" />
      <p className="hint">{publish ? '이어서 지시해도 게시 준비 단계로 실행되어 원격 저장소에는 쓰지 않습니다. 실제 반영은 위의 확인 버튼으로만 합니다.' : '같은 작업의 대화를 이어 갑니다. 앞에서 읽은 내용과 진행 기록을 그대로 씁니다.'}</p>
      <div className="row" style={{ justifyContent: 'flex-end' }}><button className="primary" disabled={busy}>보내기</button></div>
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
    follow: null as Run | null,
    loaded: false,
  }).current;
  const hooks = useRef({ onDone, onReady });
  hooks.current = { onDone, onReady };

  const add = (run: Run) => {
    if (s.ids.includes(run.id)) return;
    s.confirm = null;
    s.follow = null;
    s.ids.push(run.id);
    s.reports.set(run.id, { status: run.status, pending: run.pending_approvals || 0, asking: run.pending_questions || 0, phase: run.phase });
    redraw();
  };
  const confirmBox = async (done: Run) => {
    if (done.phase !== 'prepare' || done.status !== 'done') return;
    let plan: Plan | null = null;
    try { plan = await api<Plan>(`/api/runs/${done.id}/plan`); } catch (_) { /* no comparison file: confirm the whole report */ }
    if (s.ids[s.ids.length - 1] !== done.id) return;
    // The plan arrives after the follow-up box is drawn; it goes right under the preparation, above that box.
    s.confirm = { id: done.id, plan };
    redraw();
  };
  const finished = (id: string) => (done: Run) => {
    hooks.current.onDone?.(done);
    if (s.ids[s.ids.length - 1] !== id) return;
    confirmBox(done);
    if (done.session && done.status !== 'running') { s.follow = done; redraw(); }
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
  // The top state speaks for the whole job (its last run, as in the run list); a block that a later step
  // continued (a publish preparation) shows '이 단계 완료' rather than '완료'.
  const lastId = s.ids[s.ids.length - 1];
  const last = s.reports.get(lastId);
  return (
    <div className="chain">
      {s.ids.map((id, i) => {
        const r = s.reports.get(id) as RunReport;
        const stateNode = i === 0 && last
          ? <JobState last={last} />
          : <RunState status={r.status} pending={r.pending} step={id !== lastId && r.phase === 'prepare'} asking={r.asking} />;
        return <RunBox key={id} runId={id} stateNode={stateNode} onFinish={finished(id)}
          onReport={rep => { s.reports.set(id, { ...rep, phase: rep.phase ?? r.phase }); redraw(); }} />;
      })}
      {s.confirm ? (s.confirm.plan ? <PlanPicker plan={s.confirm.plan} confirm={confirm(s.confirm.id)} /> : <SimpleConfirm confirm={confirm(s.confirm.id)} />) : null}
      {s.follow ? <FollowBox key={s.follow.id} done={s.follow} onStart={next => { refreshActive(); add(next); }} /> : null}
    </div>
  );
}
