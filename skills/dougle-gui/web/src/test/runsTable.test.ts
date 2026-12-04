import { describe, expect, it } from 'vitest';
import { RUNS_PAGE_SIZE, runsTable } from '../pages/Runs';
import type { Run } from '../lib/types';

const kinds = ['ask', 'connect', 'fetch', 'publish', 'remove'];
const run = (i: number, extra: Partial<Run> = {}): Run => ({
  id: `${i}`.padStart(12, '0'), kind: kinds[i % 5], phase: 'run', title: `작업 ${i}`, status: 'done', created: 1000 - i, ...extra,
});

describe('작업 기록 filter and pager', () => {
  it('shows one row per job with its latest state, and counts each kind', () => {
    const runs = [run(1, { kind: 'publish', phase: 'prepare' }), run(2, { kind: 'publish', phase: 'confirm', root: run(1).id, created: 2000, status: 'failed' }),
      run(3, { kind: 'ask', denials: [{ tool: 'Bash', detail: 'x' }] })];
    const t = runsTable(runs, { kind: 'all', page: 0 });
    expect(t.roots.map(r => r.id)).toEqual([run(1).id, run(3).id]);
    expect(t.rows[0].last.status).toBe('failed');
    expect(t.filters).toEqual([['all', '전체', 2], ['ask', '질문', 1], ['publish', '공유', 1]]);
    expect(t.noted).toBe(true);
    expect(t.rows[1].denied).toBe(1);
  });

  it('pages by 20, keeps the view between redraws and clamps or resets it when the list changes', () => {
    const runs = Array.from({ length: 45 }, (_, i) => run(i));
    const view = { kind: 'all', page: 2 };
    let t = runsTable(runs, view);
    expect(t.pages).toBe(3);
    expect(t.rows).toHaveLength(45 - 2 * RUNS_PAGE_SIZE);
    // Numbers go on across pages: the third page starts at 41.
    expect(t.rows.map(r => r.no)).toEqual([41, 42, 43, 44, 45]);
    view.kind = 'ask';
    t = runsTable(runs, view);
    expect(t.rows.every(r => r.run.kind === 'ask')).toBe(true);
    expect(t.pages).toBe(1);
    expect(view.page).toBe(0);
    view.kind = 'remove';
    runsTable(runs.filter(r => r.kind !== 'remove'), view);
    expect(view.kind).toBe('all');
  });
});
