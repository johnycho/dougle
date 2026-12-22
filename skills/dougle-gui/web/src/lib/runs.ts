import { api } from './api';
import { STATUS_ICON } from './labels';
import type { Run } from './types';

// Views that follow the run list subscribe here; the sidebar poll feeds them, so runs started in other tabs show up
// without a reload. A view unsubscribes when it leaves the page.
type RunsListener = (runs: Run[]) => void;
const runListeners = new Set<RunsListener>();
export function onRuns(fn: RunsListener): () => void {
  runListeners.add(fn);
  return () => { runListeners.delete(fn); };
}

// The run the sidebar shows as running, with an open approval or question; null when none or the list failed.
export interface ActiveRun { id: string; kind: string; waiting: boolean; asking: boolean }
type ActiveListener = (active: ActiveRun | null) => void;
const activeListeners = new Set<ActiveListener>();
export function onActive(fn: ActiveListener): () => void {
  activeListeners.add(fn);
  return () => { activeListeners.delete(fn); };
}

export async function refreshActive() {
  try {
    const runs = await api<Run[]>('/api/runs');
    runListeners.forEach(fn => fn(runs));
    const running = runs.find(r => r.status === 'running');
    const waiting = !!running && (running.pending_approvals || 0) > 0;
    const asking = !!running && (running.pending_questions || 0) > 0;
    const active = running ? { id: running.id, kind: running.kind, waiting, asking } : null;
    activeListeners.forEach(fn => fn(active));
    if (waiting || asking) document.title = `${STATUS_ICON[waiting ? 'waiting' : 'asking']} Dougle`;
    else if (!document.hidden) document.title = 'Dougle';
  } catch (_) { activeListeners.forEach(fn => fn(null)); }
}

export async function startRun(kind: string, input: string, session?: string | null, refs?: string[]): Promise<Run> {
  const body: { kind: string; input: string; session?: string; history_refs?: string[] } = { kind, input };
  if (refs) body.history_refs = refs;
  if (session) body.session = session;
  const run = await api<Run>('/api/runs', { body });
  refreshActive();
  return run;
}

// The page itself never scrolls on its own: a run only keeps its terminal at the bottom (RunBox), and a screen
// opens at the top (App).
