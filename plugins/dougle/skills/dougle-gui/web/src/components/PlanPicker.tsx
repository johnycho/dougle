import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Err } from '../lib/api';
import { diffWords, type Piece } from '../lib/diff';
import { ErrorBox, ListTable } from './ui';

// The comparison a publish preparation made with the remote package, as a table per group: what goes up or changes
// and what leaves it, each item picked one by one or a whole group at once. Remote knowledge not fetched yet is only
// counted, never offered for deletion. Publishing asks once more with the exact picked list.
//
// An item the review or the sensitive-data scan held back shows its reason and starts unpicked; picking it asks once.
// The preparation proposes replacement wording for each held item in the same run, so the proposal is open under its
// row from the start, the original and the new wording side by side. Only approved proposals are applied, by another
// preparation that then compares again; 다시 제안 asks the session for another one (a run that changes nothing) and 제외
// leaves the item out of this publish. 고치기 is only the fallback for an item that came without a usable proposal.
const PLAN_CHANGE: Record<string, string> = { new: '새 항목', changed: '바뀜', conflict: '충돌(양쪽 모두 올림)' };
type ProposalText = Omit<Proposal, 'id' | 'run'>;
export interface PlanItem {
  id: string; kind?: string; change?: string; statement: string; reason?: string; hold?: string;
  // The preparation's own proposal for a held item; `proposal_invalid` when it wrote one the server could not use.
  proposal?: ProposalText; proposal_invalid?: boolean;
}
export interface Plan {
  repository?: string; branch?: string; package?: string; remote_commit?: string;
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
  ['add', '올리거나 바꿀 지식', '내 PC에만 있거나 원격과 달라진 지식입니다.'],
  ['remove', '원격에서 지울 지식', '정리하기로 지운 소스와 그 지식 중 팀 저장소에 남아 있는 것입니다.'],
];
const NO_FIX: FixHooks = { proposals: {}, errors: [], busy: false, request: () => {}, apply: () => {} };

// A group's header box picks every item that is not held (held ones only one by one), and clears the whole group.
function AllBox({ group, on, all, onChange }: { group: string; on: number; all: boolean; onChange: (checked: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (ref.current) ref.current.indeterminate = on > 0 && !all; });
  return <label className="box-hit" title="보류 항목은 빼고 모두 선택합니다."><input type="checkbox" ref={ref} data-all={group} aria-label="모두 선택" checked={all} onChange={ev => onChange(ev.target.checked)} /></label>;
}

// An id may break after each '/', so a long topic path wraps between its parts rather than inside a word.
const idParts = (id: string) => id.split('/').map((part, i, all) => <Fragment key={i}>{part}{i < all.length - 1 ? <>/<wbr /></> : null}</Fragment>);

const pieces = (list: Piece[]) => list.map((p, i) => p.kind === 'del' ? <del key={i}>{p.text}</del> : p.kind === 'ins' ? <ins key={i}>{p.text}</ins> : <Fragment key={i}>{p.text}</Fragment>);

// One heading ('수정 제안') with what changed and the hold reason it removes on the same line; then the two texts,
// '원문' and '바꿀 내용', and small buttons at the right: 승인 first. No 취소: the proposal is there from the start, and
// an item is set aside with 제외 (undone from its row).
function FixReview({ p, approved, busy, onApprove, onUndo, onAgain, onExclude }: {
  p: Proposal; approved: boolean; busy: boolean;
  onApprove: () => void; onUndo: () => void; onAgain: () => void; onExclude: () => void;
}) {
  const diff = p.action === 'edit' ? diffWords(p.original, p.proposed) : null;
  return (
    <div className="fix-review" data-fix={p.id}>
      <div className="fix-head"><strong>{diff ? '수정 제안' : '이번 공유에서 빼기 제안'}</strong>
        {p.summary ? <span className="fix-summary">{p.summary}</span> : null}
        {p.reason ? <span className="fix-reason">{diff ? `해소한 보류 이유: ${p.reason}` : `고칠 수 없는 이유: ${p.reason}`}</span> : null}</div>
      {diff ? <div className="fix-diff">
        <div className="fix-side"><div className="fix-label">원문</div><div className="fix-text" data-side="before">{pieces(diff.before)}</div></div>
        <div className="fix-side"><div className="fix-label">바꿀 내용</div><div className="fix-text" data-side="after">{pieces(diff.after)}</div></div>
      </div> : null}
      <div className="fix-foot">
        {p.path ? <span className="hint fix-path">노트 <code>{p.path}</code></span> : null}
        <div className="actions">{approved
          ? <><span className="chip ok">승인함</span><button type="button" className="mini" data-fix-undo="" onClick={onUndo}>승인 취소</button></>
          : <>{diff ? <button type="button" className="mini primary" data-fix-approve="" onClick={onApprove}>승인</button> : null}
            <button type="button" className="mini" data-fix-again="" disabled={busy} onClick={onAgain}>다시 제안</button>
            <button type="button" className={diff ? 'mini' : 'mini primary'} data-fix-exclude="" onClick={onExclude}>제외</button></>}</div>
      </div>
    </div>
  );
}

export function PlanPicker({ plan, confirm, fix = NO_FIX }: { plan: Plan; confirm: Confirm; fix?: FixHooks }) {
  const [picked, setPicked] = useState<Record<Group, Set<string>>>(() => ({
    add: new Set(plan.add.filter(i => !i.hold).map(i => i.id)), remove: new Set(plan.remove.filter(i => !i.hold).map(i => i.id)),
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

  const change = (next: Record<Group, Set<string>>) => { setPicked(next); setReview(null); setErrors([]); setGoing(false); };
  const toggle = (group: Group, item: PlanItem, on: boolean) => {
    if (on && item.hold && !window.confirm(`보류된 항목입니다(${item.hold}). 고치지 않고 이번 공유에 넣을까요?`)) return;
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
  const heldAdd = plan.add.filter(i => i.hold);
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

  const stateCell = (group: Group, item: PlanItem): ReactNode => {
    if (excluded.has(item.id)) return <>
      <span className="chip" data-state="excluded">이번 공유에서 제외</span>
      {item.hold ? <button type="button" className="mini" data-unexclude={item.id} disabled={applying} onClick={() => unexclude(item.id)}>되돌리기</button> : null}
    </>;
    if (!item.hold) return <span className="chip ok" data-state="ok">문제 없음</span>;
    const working = fix.busy && asked.has(item.id);
    return <>
      <span className="chip warn hold-badge" data-state="held" title={item.hold}>{`보류 · ${item.hold}`}</span>
      {isApproved(item.id) ? <span className="chip ok">수정안 승인함</span> : null}
      {group === 'add' && !shown(item.id) ? <button type="button" className="mini" data-fix-item={item.id} disabled={fix.busy || applying}
        title={item.proposal_invalid && !asked.has(item.id) ? '준비 단계의 수정안 형식이 맞지 않아 보여 드리지 못했습니다. 다시 받아 주세요.' : undefined}
        onClick={() => ask([item.id])}>{working ? '수정안 만드는 중…' : '고치기'}</button> : null}
    </>;
  };

  const target = [plan.repository, plan.branch, plan.package].filter(Boolean).join(' · ');
  const section = ([group, title, hint]: [Group, string, string]) => {
    const items = plan[group];
    if (!items.length) return null;
    const free = items.filter(i => !i.hold);
    const all = free.length > 0 && free.every(i => picked[group].has(i.id));
    const held = items.filter(i => i.hold).length;
    return (
      <Fragment key={group}>
        <h3>{`${title} `}<span className="chip" data-count={group}>{`${picked[group].size}/${items.length}`}</span>{held ? <>{' '}<span className="chip warn" data-held={group}>{`보류 ${held}`}</span></> : null}</h3>
        <p className="hint" style={{ marginTop: 0 }}>{hint}</p>
        {group === 'add' && heldAdd.length ? <div className="notice warn hold-bar">
          <span>{`보류 항목 ${heldAdd.length}건은 처음에 선택을 빼 두었습니다. `}{heldAdd.length > fixable.length
            ? '항목 아래 수정 제안을 원문과 비교해 승인하면, 승인한 것만 내 PC 지식에 반영한 뒤 다시 비교합니다.'
            : '고치기를 누르면 수정안을 만들고, 승인한 것만 내 PC 지식에 반영한 뒤 다시 비교합니다.'}
            {heldAdd.length > fixable.length && fixable.length ? ` 수정안이 없는 ${fixable.length}건은 고치기로 받을 수 있습니다.` : ''}</span>
          {fixable.length > 1 ? <button type="button" className="mini" data-fix-all="" disabled={fix.busy || applying} onClick={() => ask(fixable)}>{`보류 ${fixable.length}건 모두 수정안 받기`}</button> : null}
        </div> : null}
        <ListTable className="plan-table" box="plan-scroll"><colgroup><col className="c-check" /><col className="c-id" /><col /><col className="c-change" /><col className="c-state" /></colgroup>
          <thead><tr><th data-label="" data-card="check"><AllBox group={group} on={picked[group].size} all={all}
            onChange={on => change({ ...picked, [group]: on ? new Set([...free.map(i => i.id), ...items.filter(i => i.hold && picked[group].has(i.id)).map(i => i.id)]) : new Set<string>() })} /></th>
            <th data-card="main">지식 ID</th><th data-label="">내용</th><th data-card="type">변경</th><th data-card="state">상태</th></tr></thead>
          <tbody>{items.map(item => {
            const p = group === 'add' ? shown(item.id) : null;
            // A proposal belongs to its item: no line between the two, the row's tint carried on, a line only after both.
            const cls = [item.hold ? 'held' : '', p ? 'has-fix' : ''].filter(Boolean).join(' ') || undefined;
            return (
              <Fragment key={item.id}>
                <tr className={cls} data-id={item.id}>
                  <td><label className="box-hit"><input type="checkbox" name={group} value={item.id} aria-label={`${item.id} 선택`} checked={picked[group].has(item.id)} onChange={ev => toggle(group, item, ev.target.checked)} /></label></td>
                  <td className="plan-id"><code>{idParts(item.id)}</code>{item.kind === 'source' ? <>{' '}<span className="chip">소스</span></> : null}</td>
                  <td className="msg plan-msg">{item.statement}{group === 'remove' && item.reason ? <span className="hint">{` · ${item.reason}`}</span> : null}</td>
                  <td className="plan-change">{group === 'add' ? PLAN_CHANGE[item.change || ''] || item.change || '-' : '삭제'}</td>
                  <td className="plan-state"><div className="state-box">{stateCell(group, item)}</div></td>
                </tr>
                {p ? <tr className={item.hold ? 'fix-row held' : 'fix-row'} data-fix-for={item.id}><td colSpan={5}><FixReview p={p} approved={isApproved(item.id)} busy={fix.busy || applying}
                  onApprove={() => approve(p)} onUndo={() => setApproved(prev => { const next = { ...prev }; delete next[p.id]; return next; })}
                  onAgain={() => again(p)} onExclude={() => exclude(p.id)} /></td></tr> : null}
              </Fragment>
            );
          })}</tbody>
        </ListTable>
        {group === 'add' && approvedPicks.length && open.length ? <div className="actions fix-apply"><span className="hint">{`승인한 수정안 ${approvedPicks.length}건 · 정하지 않은 수정안 ${open.length}건. 나머지를 정하면 함께 반영합니다.`}</span>
          <button type="button" data-fix-apply="" disabled={applying || fix.busy} onClick={() => apply(approvedPicks)}>{`승인한 ${approvedPicks.length}건 지금 반영`}</button></div> : null}
        {group === 'add' ? [...fix.errors, ...fixErrors].map((e, i) => <ErrorBox key={i} err={e} />) : null}
      </Fragment>
    );
  };
  const list = (group: Group, verb: string, ids: string[]) => {
    const items = plan[group].filter(item => ids.includes(item.id));
    return items.length ? <><h3>{`${verb} ${items.length}개`}</h3><ul>{items.map(item => <li key={item.id}><code>{item.id}</code>{` ${item.statement}`}{item.hold ? <>{' '}<span className="chip warn">{`보류 · ${item.hold}`}</span></> : null}</li>)}</ul></> : null;
  };

  return (
    <div className="panel confirm plan"><h2 style={{ marginTop: 0 }}>원격과 비교한 결과</h2>
      {target ? <p className="hint" style={{ marginTop: 0 }}>{target}{plan.remote_commit ? <>{' · 원격 '}<code>{plan.remote_commit.slice(0, 12)}</code></> : null}</p> : null}
      {plan.add.length || plan.remove.length ? GROUPS.map(section) : <p className="empty">원격과 다른 점이 없습니다. 올릴 것이 없습니다.</p>}
      {plan.kept.length ? <details><summary>{`지울 수 없어 남는 지식 ${plan.kept.length}개`}</summary><ul>{plan.kept.map(item => <li key={item.id}><code>{item.id}</code>{` ${item.statement} `}<span className="hint">{item.reason}</span></li>)}</ul></details> : null}
      {plan.remote_new ? <div className="notice ok">{`원격에 아직 가져오지 않은 지식이 ${plan.remote_new}개 있습니다. 게시해도 그대로 남으며, `}<a href="#/fetch">가져오기</a>로 받을 수 있습니다.</div> : null}
      <div className="actions"><span className="hint" data-picked="">{`올림 ${up}개 · 삭제 ${down}개 선택`}</span><button className="primary" data-review="" disabled={!(up || down) || applying}
        onClick={() => { setErrors([]); setGoing(false); setReview({ add: order('add'), remove: order('remove'), seq: (review?.seq || 0) + 1 }); }}>반영</button></div>
      <div data-review-box="">{review ? <>
        <div className="notice warn">아래 내용을 팀 저장소에 반영합니다. 고르지 않은 항목은 내 PC와 원격 모두 그대로 둡니다.{review.remove.length ? ' 지운 지식은 팀원이 다음에 가져오기를 하면 팀원의 더글에서도 빠집니다.' : ''}</div>
        {list('add', '올림', review.add)}{list('remove', '삭제', review.remove)}
        <div className="actions"><button type="button" data-cancel="" onClick={() => setReview(null)}>취소</button><button type="button" className="primary" data-go="" disabled={going}
          onClick={() => { setGoing(true); confirm({ selection: { add: review.add, remove: review.remove } }, e => { setErrors(l => [...l, e]); setGoing(false); }); }}>이대로 반영</button></div>
        {errors.map((e, i) => <ErrorBox key={i} err={e} />)}
      </> : null}</div>
    </div>
  );
}
