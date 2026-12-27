import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Err } from '../lib/api';
import { diffWords, type Piece } from '../lib/diff';
import { ErrorBox, ListTable } from './ui';

// The comparison a publish preparation made with the remote package, as a table per group: what goes up or changes
// and what leaves it, each item picked one by one or a whole group at once. Remote knowledge not fetched yet is only
// counted, never offered for deletion. Publishing asks once more with the exact picked list.
//
// An item the review or the sensitive-data scan held back is shown as 변경 필요 with its reason on a line of its own,
// and stays locked until a new comparison clears it. The preparation proposes replacement wording for each held item in the
// same run, so the proposal is open under its row from the start, the original and the new wording side by side. Only
// approved proposals are applied, by another preparation that then compares again (다시 확인 중); 다시 제안 asks the
// session for another one (a run that changes nothing) and 제외 leaves the item out of this publish (제외됨).
// 변경안 받기 is only the fallback for an item that came without a usable proposal. The reasons are the model's own words
// and are shown as written, also those of plans made before the plain-wording rule.
//
// The 타입 column: 추가 (new here), 변경 (changed; a conflict keeps both sides), 삭제 (leaves the remote package).
const PLAN_TYPE: Record<string, [string, string?]> = { new: ['추가'], changed: ['변경'], conflict: ['지식 충돌', '두 설명과 근거를 함께 보관합니다.'], resolution: ['정정', '근거를 확인하고 직접 선택해 주세요.'] };
// A hold without a reason (`true`, or the old `[보류]` prefix alone) reaches the page as '보류'.
const holdReason = (hold?: string) => (hold && hold !== '보류' ? hold : '');
const NO_REASON = '검토에서 변경이 필요하다고 표시됐지만 이유가 적혀 있지 않습니다.';
type ProposalText = Omit<Proposal, 'id' | 'run'>;
export interface PlanItem {
  id: string; picked?: boolean; requires?: string[]; kind?: string; change?: string; statement: string; reason?: string; hold?: string; structural?: boolean;
  // The preparation's own proposal for a held item; `proposal_invalid` when it wrote one the server could not use.
  proposal?: ProposalText; proposal_invalid?: boolean;
}
export interface Plan {
  revision?: string; repository?: string; branch?: string; package?: string; remote_commit?: string;
  add: PlanItem[]; remove: PlanItem[]; kept: PlanItem[]; remote_new?: number;
}
// A proposal from the preparation or a fix run (`run`): replacement wording, or leaving the item out when it cannot
// be fixed.
export interface Proposal { id: string; run: string; action: 'edit' | 'exclude'; path?: string; original: string; proposed: string; summary?: string; reason?: string }
export interface FixPick { run: string; id: string }
type Group = 'add' | 'remove';
export type Confirm = (body: object, onError: (e: Err) => void) => Promise<void>;
export interface FixHooks {
  proposals: Record<string, Proposal>;
  errors: Err[];
  // A fix run of this comparison is still working.
  busy: boolean;
  request: (ids: string[], again: boolean, onError: (e: Err) => void) => void;
  apply: (picks: FixPick[], onError: (e: Err) => void) => void;
}
const GROUPS: [Group, string, string][] = [
  ['add', '추가하거나 변경할 지식', '내 PC에만 있거나 원격과 달라진 지식입니다.'],
  ['remove', '원격에서 삭제할 지식', '팀원이 다음에 가져오면 해당 사본도 삭제됩니다. 팀에 남길 항목은 선택을 해제하세요.'],
];
const NO_FIX: FixHooks = { proposals: {}, errors: [], busy: false, request: () => {}, apply: () => {} };

// A group's header box picks every item that is not held (held items stay disabled), and clears the whole group.
function AllBox({ group, on, all, onChange }: { group: string; on: number; all: boolean; onChange: (checked: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (ref.current) ref.current.indeterminate = on > 0 && !all; });
  return <label className="box-hit" title="변경이 필요한 항목과 정정안은 제외하고 선택합니다."><input type="checkbox" ref={ref} data-all={group} aria-label="모두 선택" checked={all} onChange={ev => onChange(ev.target.checked)} /></label>;
}

// An id may break after each '/', so a long topic path wraps between its parts rather than inside a word.
// An id or a note path breaks only after a slash, never inside a name.
const idParts = (id: string) => id.split('/').map((part, i, all) => <Fragment key={i}>{part}{i < all.length - 1 ? <>/<wbr /></> : null}</Fragment>);

function typeCell(group: Group, item: PlanItem): ReactNode {
  if (group === 'remove') return '삭제';
  const [name, note] = PLAN_TYPE[item.change || ''] || [item.change || '-'];
  return note ? <>{name}<span className="hint type-note">{note}</span></> : name;
}

const pieces = (list: Piece[]) => list.map((p, i) => p.kind === 'del' ? <del key={i}>{p.text}</del> : p.kind === 'ins' ? <ins key={i}>{p.text}</ins> : <Fragment key={i}>{p.text}</Fragment>);

// One heading ('변경 제안') with what was changed on the same line; then the two texts, '변경 전' and '변경 후', and
// small buttons at the right: 승인 first. The problem a fix removes is the row's own reason, so it is repeated
// ('변경한 이유') only when it says something the summary and the row do not. No 취소: the proposal is there from the
// start, and an item is set aside with 제외 (undone from its row).
const same = (a = '', b = '') => a.replace(/[\s.。]+$/u, '').trim() === b.replace(/[\s.。]+$/u, '').trim();
function FixReview({ p, hold, approved, busy, onApprove, onUndo, onAgain, onExclude }: {
  p: Proposal; hold?: string; approved: boolean; busy: boolean;
  onApprove: () => void; onUndo: () => void; onAgain: () => void; onExclude: () => void;
}) {
  const diff = p.action === 'edit' ? diffWords(p.original, p.proposed) : null;
  const reason = p.reason && (diff ? !same(p.reason, p.summary) && !same(p.reason, holdReason(hold)) : true) ? p.reason : '';
  return (
    <div className="fix-review" data-fix={p.id}>
      <div className="fix-head"><strong>{diff ? '변경 제안' : '제외 제안'}</strong>
        {p.summary ? <span className="fix-summary">{p.summary}</span> : null}
        {reason ? <span className="fix-reason">{diff ? `변경한 이유: ${reason}` : `제외하는 이유: ${reason}`}</span> : null}</div>
      {diff ? <div className="fix-diff">
        <div className="fix-side"><div className="fix-label">변경 전</div><div className="fix-text" data-side="before">{pieces(diff.before)}</div></div>
        <div className="fix-side"><div className="fix-label">변경 후</div><div className="fix-text" data-side="after">{pieces(diff.after)}</div></div>
      </div> : null}
      <div className="fix-foot">
        {p.path ? <span className="hint fix-path"><span>노트</span><code>{idParts(p.path)}</code></span> : null}
        <div className="actions">{approved
          ? <><span className="chip ok">승인함</span><button type="button" className="mini" data-fix-undo="" onClick={onUndo}>승인 취소</button></>
          : <>{diff ? <button type="button" className="mini primary" data-fix-approve="" onClick={onApprove}>승인</button> : null}
            <button type="button" className="mini" data-fix-again="" disabled={busy} onClick={onAgain}>다시 제안</button>
            <button type="button" className={diff ? 'mini' : 'mini primary'} data-fix-exclude="" onClick={onExclude}>제외</button></>}</div>
      </div>
    </div>
  );
}

// Losing a prerequisite removes only its dependants. Restoring it never opts them back in.
function eligible(plan: Plan, next: Record<Group, Set<string>>) {
  const add = new Set(next.add);
  const dependants = new Map<string, string[]>();
  for (const item of plan.add) for (const id of item.requires || []) {
    if (!dependants.has(id)) dependants.set(id, []);
    dependants.get(id)!.push(item.id);
  }
  const missing = [...dependants.keys()].filter(id => !add.has(id));
  for (const id of missing) for (const child of dependants.get(id) || []) {
    if (add.delete(child)) missing.push(child);
  }
  return { ...next, add };
}

export function PlanPicker({ plan, confirm, fix = NO_FIX }: { plan: Plan; confirm: Confirm; fix?: FixHooks }) {
  const [picked, setPicked] = useState<Record<Group, Set<string>>>(() => eligible(plan, {
    add: new Set(plan.add.filter(i => !i.hold && i.picked !== false && i.change !== 'resolution').map(i => i.id)),
    remove: new Set(plan.remove.filter(i => !i.hold && i.picked !== false).map(i => i.id)),
  }));
  // The last look before the write: the exact picked items, and that unpicked ones stay as they are on both sides.
  const [review, setReview] = useState<{ add: string[]; remove: string[]; seq: number } | null>(null);
  const [errors, setErrors] = useState<Err[]>([]);
  const [going, setGoing] = useState(false);
  // Per held item: the proposal run approved or put aside (취소), items left out of this publish, items asked for.
  const [approved, setApproved] = useState<Record<string, string>>({});
  const [dismissed, setDismissed] = useState<Record<string, string>>({});
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [asked, setAsked] = useState<Set<string>>(new Set());
  const [fixErrors, setFixErrors] = useState<Err[]>([]);
  const [applying, setApplying] = useState(false);

  const change = (next: Record<Group, Set<string>>) => { setPicked(eligible(plan, next)); setReview(null); setErrors([]); setGoing(false); };
  const toggle = (group: Group, item: PlanItem, on: boolean) => {
    if (item.hold) return;
    const set = new Set(picked[group]);
    if (on) set.add(item.id); else set.delete(item.id);
    if (on && excluded.has(item.id)) setExcluded(prev => { const next = new Set(prev); next.delete(item.id); return next; });
    change({ ...picked, [group]: set });
  };
  const order = (group: Group) => plan[group].filter(i => picked[group].has(i.id)).map(i => i.id);
  const up = picked.add.size;
  const down = picked.remove.size;

  // The proposal shown under an item: the latest one, unless it was put aside or the item was left out.
  const shown = (id: string): Proposal | null => {
    const p = fix.proposals[id];
    return p && dismissed[id] !== p.run && !excluded.has(id) ? p : null;
  };
  const isApproved = (id: string) => { const p = shown(id); return !!p && p.action === 'edit' && approved[id] === p.run; };
  const heldAdd = plan.add.filter(i => i.hold && !i.structural);
  const open = heldAdd.filter(i => shown(i.id) && !isApproved(i.id));
  const approvedPicks = heldAdd.filter(i => isApproved(i.id)).map(i => ({ run: (shown(i.id) as Proposal).run, id: i.id }));
  // Held items with nothing open: no proposal waiting for a decision and not left out.
  const fixable = heldAdd.filter(i => !excluded.has(i.id) && !shown(i.id)).map(i => i.id);

  const ask = (ids: string[], again = false) => {
    if (!ids.length) return;
    setFixErrors([]);
    setAsked(prev => new Set([...prev, ...ids]));
    fix.request(ids, again, e => setFixErrors(l => [...l, e]));
  };
  const apply = (picks: FixPick[]) => {
    if (!picks.length) return;
    setApplying(true);
    setFixErrors([]);
    fix.apply(picks, e => { setFixErrors(l => [...l, e]); setApplying(false); });
  };
  const approve = (p: Proposal) => {
    setApproved(prev => ({ ...prev, [p.id]: p.run }));
    // The last open proposal decided: apply what was approved at once.
    if (open.length === 1 && open[0].id === p.id) apply([...approvedPicks, { run: p.run, id: p.id }]);
  };
  const exclude = (id: string) => {
    setExcluded(prev => new Set([...prev, id]));
    if (picked.add.has(id)) { const set = new Set(picked.add); set.delete(id); change({ ...picked, add: set }); }
    if (open.length === 1 && open[0].id === id && approvedPicks.length) apply(approvedPicks);
  };
  // 다시 제안 puts the shown proposal aside while the next one is made.
  const again = (p: Proposal) => { setDismissed(prev => ({ ...prev, [p.id]: p.run })); ask([p.id], true); };
  const unexclude = (id: string) => setExcluded(prev => { const next = new Set(prev); next.delete(id); return next; });

  // The states, in words a reader without the review's terms follows: 공유 가능 (green),
  // 변경 필요 (orange, the reason on its own line; 확인 필요 for a held removal, which has nothing to change), 변경 승인함,
  // 다시 확인 중 while the approved fixes are sent to be applied and compared again, and 제외됨 (grey, with 되돌리기).
  const stateCell = (group: Group, item: PlanItem): ReactNode => {
    if (excluded.has(item.id)) return <>
      <span className="chip" data-state="excluded">제외됨</span>
      {item.hold ? <button type="button" className="mini" data-unexclude={item.id} disabled={applying} onClick={() => unexclude(item.id)}>되돌리기</button> : null}
    </>;
    if (!item.hold) return <span className="chip ok" data-state="ok">공유 가능</span>;
    const working = fix.busy && asked.has(item.id);
    const done = isApproved(item.id);
    return <>
      {done ? (applying ? <span className="chip accent" data-state="checking">다시 확인 중</span> : <span className="chip ok" data-state="approved">변경 승인함</span>)
        : <span className="chip warn" data-state="held">{group === 'add' && !item.structural ? '변경 필요' : '확인 필요'}</span>}
      {group === 'add' && !item.structural && !shown(item.id) ? <button type="button" className="mini" data-fix-item={item.id} disabled={fix.busy || applying}
        title={item.proposal_invalid && !asked.has(item.id) ? '처음 만든 변경안을 읽을 수 없어 보여 드리지 못했습니다. 변경안 받기를 눌러 다시 받아 주세요.' : undefined}
        onClick={() => ask([item.id])}>{working ? '변경안 만드는 중…' : '변경안 받기'}</button> : null}
      <span className="state-reason" data-reason="">{holdReason(item.hold) || NO_REASON}</span>
    </>;
  };

  const target = [plan.repository, plan.branch, plan.package].filter(Boolean).join(' · ');
  const section = ([group, title, hint]: [Group, string, string]) => {
    const items = plan[group];
    if (!items.length) return null;
    const free = items.filter(i => !i.hold && i.change !== 'resolution');
    const all = free.length > 0 && free.every(i => picked[group].has(i.id));
    const held = items.filter(i => i.hold).length;
    return (
      <Fragment key={group}>
        <h3>{`${title} `}<span className="chip" data-count={group}>{`${picked[group].size}/${items.length}`}</span>{held ? <>{' '}<span className="chip warn" data-held={group}>{`${group === 'add' && heldAdd.length === held ? '변경 필요' : '확인 필요'} ${held}`}</span></> : null}</h3>
        <p className="hint" style={{ marginTop: 0 }}>{hint}</p>
        {group === 'add' && heldAdd.length ? <div className="notice warn hold-bar">
          <span>{`변경이 필요한 항목 ${heldAdd.length}건은 수정 전에는 공유할 수 없습니다. `}{heldAdd.length > fixable.length
            ? '항목 아래 변경 제안의 변경 전과 변경 후를 비교해 승인하면, 승인한 것만 공유용 사본에 반영한 뒤 다시 확인합니다.'
            : '변경안 받기를 누르면 변경안을 만들고, 승인한 것만 공유용 사본에 반영한 뒤 다시 확인합니다.'}
            {heldAdd.length > fixable.length && fixable.length ? ` 변경안이 없는 ${fixable.length}건은 변경안 받기로 받을 수 있습니다.` : ''}</span>
          {fixable.length > 1 ? <button type="button" className="mini" data-fix-all="" disabled={fix.busy || applying} onClick={() => ask(fixable)}>{`${fixable.length}건 모두 변경안 받기`}</button> : null}
        </div> : null}
        <ListTable className="plan-table" box="plan-scroll"><colgroup><col className="c-check" /><col className="c-id" /><col /><col className="c-change" /><col className="c-state" /></colgroup>
          <thead><tr><th data-label="" data-card="check"><AllBox group={group} on={picked[group].size} all={all}
            onChange={on => change({ ...picked, [group]: on ? new Set([...free.map(i => i.id), ...items.filter(i => !i.hold && i.change === 'resolution' && picked[group].has(i.id)).map(i => i.id)]) : new Set<string>() })} /></th>
            <th data-card="main">지식 ID</th><th data-label="">내용</th><th data-card="type">타입</th><th data-card="state">상태</th></tr></thead>
          <tbody>{items.map(item => {
            const missing = (item.requires || []).filter(id => !picked.add.has(id));
            const p = group === 'add' && !item.structural ? shown(item.id) : null;
            // A proposal belongs to its item: no line between the two, the row's tint carried on, a line only after both.
            const cls = [item.hold ? 'held' : '', p ? 'has-fix' : ''].filter(Boolean).join(' ') || undefined;
            return (
              <Fragment key={item.id}>
                <tr className={cls} data-id={item.id}>
                  <td><label className="box-hit"><input type="checkbox" name={group} value={item.id} aria-label={`${item.id} 선택`} disabled={!!item.hold || !!missing.length} checked={picked[group].has(item.id)} onChange={ev => toggle(group, item, ev.target.checked)} /></label></td>
                  <td className="plan-id"><code>{idParts(item.id)}</code>{item.kind === 'source' ? <>{' '}<span className="chip">소스</span></> : null}</td>
                  <td className="msg plan-msg">{item.statement}{item.reason && (group === 'remove' || item.change === 'conflict' || item.change === 'resolution') ? <span className="hint">{` · ${item.reason}`}</span> : null}</td>
                  <td className="plan-change">{typeCell(group, item)}</td>
                  <td className="plan-state"><div className="state-box">{missing.length && !item.hold ? <span className="state-reason">필수 근거 {missing.join(', ')}를 선택해야 공유할 수 있습니다.</span> : stateCell(group, item)}</div></td>
                </tr>
                {p ? <tr className={item.hold ? 'fix-row held' : 'fix-row'} data-fix-for={item.id}><td colSpan={5}><FixReview p={p} hold={item.hold} approved={isApproved(item.id)} busy={fix.busy || applying}
                  onApprove={() => approve(p)} onUndo={() => setApproved(prev => { const next = { ...prev }; delete next[p.id]; return next; })}
                  onAgain={() => again(p)} onExclude={() => exclude(p.id)} /></td></tr> : null}
              </Fragment>
            );
          })}</tbody>
        </ListTable>
        {group === 'add' && approvedPicks.length && open.length ? <div className="actions fix-apply"><span className="hint">{`변경안 ${approvedPicks.length}건을 승인했고 ${open.length}건은 아직 정하지 않았습니다. 나머지를 정하면 함께 반영합니다.`}</span>
          <button type="button" data-fix-apply="" disabled={applying || fix.busy} onClick={() => apply(approvedPicks)}>{`승인한 ${approvedPicks.length}건 지금 반영`}</button></div> : null}
        {group === 'add' ? [...fix.errors, ...fixErrors].map((e, i) => <ErrorBox key={i} err={e} />) : null}
      </Fragment>
    );
  };
  const list = (group: Group, verb: string, ids: string[]) => {
    const items = plan[group].filter(item => ids.includes(item.id));
    return items.length ? <><h3>{`${verb} ${items.length}개`}</h3><ul>{items.map(item => <li key={item.id}><code>{idParts(item.id)}</code>{` ${item.statement}`}{item.change === 'conflict' && <strong> · 충돌한 두 설명을 함께 보관합니다.</strong>}
        {item.change === 'resolution' && <strong> · 정정 근거 {item.reason}</strong>}</li>)}</ul></> : null;
  };

  return (
    <div className="panel confirm plan"><h2 style={{ marginTop: 0 }}>원격과 비교한 결과</h2>
      {target ? <p className="hint" style={{ marginTop: 0 }}>{target}{plan.remote_commit ? <>{' · 원격 '}<code>{plan.remote_commit.slice(0, 12)}</code></> : null}</p> : null}
      {plan.add.concat(plan.remove).some(i => i.structural) && <p className="notice warn">기존 문단 보존을 확인하지 못한 항목은 선택할 수 없습니다. 보류 이유를 확인하고 다시 비교해 주세요.</p>}
      {plan.add.length || plan.remove.length ? GROUPS.map(section) : !plan.kept.length && <p className="empty">반영할 변경 사항이 없습니다.</p>}
      {plan.kept.length ? <details open><summary>{`삭제 보류 ${plan.kept.length}개`}</summary><ul>{plan.kept.map(item => <li key={item.id}><code>{idParts(item.id)}</code>{` ${item.statement} `}<span className="hint">{item.reason}</span></li>)}</ul></details> : null}
      {plan.remote_new ? <div className="notice ok">{`원격에 아직 가져오지 않은 지식이 ${plan.remote_new}개 있습니다. 게시해도 그대로 남으며, `}<a href="#/fetch">가져오기</a>로 받을 수 있습니다.</div> : null}
      <div className="actions"><span className="hint" data-picked="">{`올릴 지식 ${up}개 · 삭제할 지식 ${down}개 선택`}</span><button className="primary" data-review="" disabled={!(up || down) || applying}
        onClick={() => { setErrors([]); setGoing(false); setReview({ add: order('add'), remove: order('remove'), seq: (review?.seq || 0) + 1 }); }}>반영</button></div>
      <div data-review-box="">{review ? <>
        <div className="notice warn">아래 내용을 팀 저장소에 반영합니다. 고르지 않은 항목은 내 PC와 원격 모두 그대로 둡니다.{review.remove.length ? ' 팀원이 다음에 가져오면 해당 사본을 백업한 뒤 삭제합니다. 팀원이 직접 연결한 근거와 정정은 남습니다.' : ''}</div>
        {list('add', '올릴 지식', review.add)}{list('remove', '삭제할 지식', review.remove)}
        <div className="actions"><button type="button" data-cancel="" onClick={() => setReview(null)}>취소</button><button type="button" className="primary" data-go="" disabled={going}
          onClick={() => { setGoing(true); confirm({ selection: { revision: plan.revision, add: review.add, remove: review.remove } }, e => { setErrors(l => [...l, e]); setGoing(false); }); }}>{review.remove.length ? '삭제 ' + review.remove.length + '건 포함하여 게시' : '이대로 반영'}</button></div>
        {errors.map((e, i) => <ErrorBox key={i} err={e} />)}
      </> : null}</div>
    </div>
  );
}
