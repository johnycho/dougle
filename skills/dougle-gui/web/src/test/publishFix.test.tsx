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

describe('보류 항목 고치기 흐름', () => {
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

  it('cancelling a proposal sends nothing to the server', async () => {
    FakeSource.all = [];
    vi.stubGlobal('EventSource', FakeSource);
    const calls = stubFetch({
      '/api/runs': [run(PREP, 'prepare', 'done'), run(FIX, 'fix', 'done', PREP)],
      [`/api/runs/${PREP}`]: run(PREP, 'prepare', 'done'),
      [`/api/runs/${PREP}/plan`]: PLAN,
      [`/api/runs/${FIX}`]: run(FIX, 'fix', 'done', PREP),
      [`/api/runs/${FIX}/fix`]: { run: FIX, parent: PREP, items: [
        { id: 'x/C02', action: 'edit', original: '보고 홍길동', proposed: '보고 담당자' }] },
    });
    await act(async () => { render(<Chain rootId={PREP} />); });
    await settle();
    await act(async () => { FakeSource.end(PREP); FakeSource.end(FIX); });
    await settle();
    const before = calls.length;
    await act(async () => { fireEvent.click(document.querySelector('[data-fix-cancel]') as HTMLButtonElement); });
    expect(document.querySelector('tr.fix-row')).toBeNull();
    expect(calls.slice(before).filter(c => c.method === 'POST')).toEqual([]);
    expect((document.querySelector('tr[data-id="x/C02"] input') as HTMLInputElement).checked).toBe(false);
  });
});
