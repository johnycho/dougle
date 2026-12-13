import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Chain } from '../components/Chain';
import type { Plan } from '../components/PlanPicker';
import { stubFetch } from './fetchStub';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// A run's event stream, ended by hand: the box then reads the run again and reports it finished.
class FakeSource {
  static all: FakeSource[] = [];
  url: string;
  onmessage: ((ev: { data: string }) => void) | null = null;
  ends: (() => void)[] = [];
  constructor(url: string) { this.url = url; FakeSource.all.push(this); }
  addEventListener(name: string, fn: () => void) { if (name === 'end') this.ends.push(fn); }
  close() {}
  static end(id: string) {
    const source = FakeSource.all.find(s => s.url.includes(`/api/runs/${id}/events`));
    source?.onmessage?.({ data: JSON.stringify({ kind: 'exit', status: 'done', at: 1796800100 }) });
    source?.ends.forEach(fn => fn());
  }
}

const PREP = 'aaaaaaaaaaaa';
const FIX = 'bbbbbbbbbbbb';
const APPLY = 'cccccccccccc';
const run = (id: string, phase: string, status: string, parent: string | null = null) => ({
  id, kind: 'publish', phase, status, title: '공유', created: 1796800000 + (id === PREP ? 0 : id === FIX ? 10 : 20),
  root: PREP, parent, session: 'sess-1',
});
const PLAN: Plan = {
  repository: 'org/knowledge', branch: 'main', package: 'knowledge/x/', remote_commit: 'abc',
  add: [
    { id: 'x/C01', kind: 'claim', change: 'new', statement: '문제 없는 항목', hold: '' },
    { id: 'x/C02', kind: 'claim', change: 'new', statement: '반품 화면 변경 이력', hold: '직원 이름 포함' },
  ],
  remove: [], kept: [], remote_new: 0,
};
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });

describe('변경이 필요한 항목의 변경안 흐름', () => {
  it('keeps the table while a fix run works, opens its proposal in the table, and prepares again on approval', async () => {
    FakeSource.all = [];
    vi.stubGlobal('EventSource', FakeSource);
    const state = { fix: 'running' };
    const calls = stubFetch({
      '/api/runs': [run(PREP, 'prepare', 'done')],
      [`/api/runs/${PREP}`]: run(PREP, 'prepare', 'done'),
      [`/api/runs/${PREP}/plan`]: PLAN,
      [`/api/runs/${PREP}/fix`]: () => run(FIX, 'fix', 'running', PREP),
      [`/api/runs/${FIX}`]: () => run(FIX, 'fix', state.fix, PREP),
      [`/api/runs/${FIX}/fix`]: { run: FIX, parent: PREP, items: [
        { id: 'x/C02', action: 'edit', path: 'knowledge/x.md', original: '보고 홍길동', proposed: '보고 담당자', summary: '이름을 역할로', reason: '직원 이름 포함' }] },
      [`/api/runs/${PREP}/fix/apply`]: run(APPLY, 'prepare', 'running', PREP),
      [`/api/runs/${APPLY}`]: run(APPLY, 'prepare', 'running', PREP),
    });
    await act(async () => { render(<Chain rootId={PREP} />); });
    await settle();
    await act(async () => { FakeSource.end(PREP); });
    await settle();
    const box = (id: string) => document.querySelector(`tr[data-id="${id}"] input`) as HTMLInputElement;
    expect(box('x/C01').checked).toBe(true);
    expect(box('x/C02').checked).toBe(false);

    await act(async () => { fireEvent.click(document.querySelector('[data-fix-item="x/C02"]') as HTMLButtonElement); });
    await settle();
    const post = calls.find(c => c.url === `/api/runs/${PREP}/fix`);
    expect(post?.method).toBe('POST');
    expect(post?.body).toEqual({ items: ['x/C02'], again: false });
    // The fix run comes after the table, which stays (with the pick made) and can still be confirmed.
    const children = [...(document.querySelector('.chain') as HTMLElement).children];
    const at = children.findIndex(el => el.classList.contains('plan'));
    expect(at).toBeGreaterThanOrEqual(0);
    expect(children.length).toBeGreaterThan(at + 1);
    expect(box('x/C01').checked).toBe(true);
    expect(document.querySelector('[data-review]')).not.toBeNull();

    state.fix = 'done';
    await act(async () => { FakeSource.end(FIX); });
    await settle();
    const proposal = document.querySelector('tr.fix-row [data-fix="x/C02"]') as HTMLElement;
    expect(proposal).not.toBeNull();
    expect(proposal.querySelector('[data-side="before"] del')?.textContent).toBe('홍길동');
    expect(proposal.querySelector('[data-side="after"] ins')?.textContent).toBe('담당자');

    await act(async () => { fireEvent.click(proposal.querySelector('[data-fix-approve]') as HTMLButtonElement); });
    await settle();
    const apply = calls.find(c => c.url === `/api/runs/${PREP}/fix/apply`);
    expect(apply?.body).toEqual({ picks: [{ run: FIX, id: 'x/C02' }] });
    // A new preparation replaces the old comparison; its own table comes when it finishes.
    expect(document.querySelector('.plan')).toBeNull();
  });

  it('opens the proposals the preparation made at once, applies an approved one, and picks the item once it compares clean', async () => {
    FakeSource.all = [];
    vi.stubGlobal('EventSource', FakeSource);
    const state = { apply: 'running' };
    const own = { action: 'edit', path: 'knowledge/x.md', original: '보고 홍길동', proposed: '보고 담당자', summary: '이름을 역할로', reason: '직원 이름 포함' };
    const plan: Plan = { ...PLAN, add: [PLAN.add[0], { ...PLAN.add[1], proposal: own as Plan['add'][0]['proposal'] },
      { id: 'x/C03', kind: 'claim', change: 'new', statement: '형식이 틀린 수정안', hold: '보안 세부', proposal_invalid: true }] };
    const calls = stubFetch({
      '/api/runs': [run(PREP, 'prepare', 'done')],
      [`/api/runs/${PREP}`]: run(PREP, 'prepare', 'done'),
      [`/api/runs/${PREP}/plan`]: plan,
      [`/api/runs/${PREP}/fix/apply`]: run(APPLY, 'prepare', 'running', PREP),
      [`/api/runs/${APPLY}`]: () => run(APPLY, 'prepare', state.apply, PREP),
      // Compared again after the approved wording went in: the item is no longer held.
      [`/api/runs/${APPLY}/plan`]: { ...PLAN, add: [PLAN.add[0], { ...PLAN.add[1], hold: '' }] },
    });
    await act(async () => { render(<Chain rootId={PREP} />); });
    await settle();
    await act(async () => { FakeSource.end(PREP); });
    await settle();
    const box = (id: string) => document.querySelector(`tr[data-id="${id}"] input`) as HTMLInputElement;
    // No 고치기 needed and no extra run: the proposal is under its row from the start, the item still unpicked.
    const proposal = document.querySelector('tr.fix-row [data-fix="x/C02"]') as HTMLElement;
    expect(proposal).not.toBeNull();
    expect(proposal.querySelector('[data-side="before"] del')?.textContent).toBe('홍길동');
    expect(document.querySelector('[data-fix-item="x/C02"]')).toBeNull();
    expect(box('x/C02').checked).toBe(false);
    expect(calls.filter(c => c.method === 'POST')).toEqual([]);
    // A proposal the server could not use falls back to 고치기.
    expect(document.querySelector('[data-fix-item="x/C03"]')).not.toBeNull();
    expect(document.querySelector('tr.fix-row [data-fix="x/C03"]')).toBeNull();

    // Approving the only open proposal applies it at once, naming the preparation as its source.
    await act(async () => { fireEvent.click(proposal.querySelector('[data-fix-approve]') as HTMLButtonElement); });
    await settle();
    const apply = calls.find(c => c.url === `/api/runs/${PREP}/fix/apply`);
    expect(apply?.body).toEqual({ picks: [{ run: PREP, id: 'x/C02' }] });
    expect(document.querySelector('.plan')).toBeNull();

    state.apply = 'done';
    await act(async () => { FakeSource.end(APPLY); });
    await settle();
    expect(box('x/C02').checked).toBe(true);
    expect(document.querySelector('tr[data-id="x/C02"] [data-state="ok"]')).not.toBeNull();
  });

  it('a later fix run’s proposal (다시 제안) replaces the preparation’s own', async () => {
    FakeSource.all = [];
    vi.stubGlobal('EventSource', FakeSource);
    const own = { action: 'edit', original: '보고 홍길동', proposed: '보고 담당자' } as Plan['add'][0]['proposal'];
    stubFetch({
      '/api/runs': [run(PREP, 'prepare', 'done'), run(FIX, 'fix', 'done', PREP)],
      [`/api/runs/${PREP}`]: run(PREP, 'prepare', 'done'),
      [`/api/runs/${PREP}/plan`]: { ...PLAN, add: [PLAN.add[0], { ...PLAN.add[1], proposal: own }] },
      [`/api/runs/${FIX}`]: run(FIX, 'fix', 'done', PREP),
      [`/api/runs/${FIX}/fix`]: { run: FIX, parent: PREP, items: [
        { id: 'x/C02', action: 'edit', original: '보고 홍길동', proposed: '보고 입고 운영 담당' }] },
    });
    await act(async () => { render(<Chain rootId={PREP} />); });
    await settle();
    // Either order of finishing ends with the fix run's proposal.
    await act(async () => { FakeSource.end(FIX); FakeSource.end(PREP); });
    await settle();
    expect(document.querySelector('tr.fix-row [data-side="after"]')?.textContent).toBe('보고 입고 운영 담당');
  });
});
