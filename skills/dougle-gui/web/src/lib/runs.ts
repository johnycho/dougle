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

export async function startRun(kind: string, input: string, session?: string | null): Promise<Run> {
  const body: { kind: string; input: string; session?: string } = { kind, input };
  if (session) body.session = session;
  const run = await api<Run>('/api/runs', { body });
  refreshActive();
  return run;
}

// Keeps the window at the bottom of `el` while it grows (answer text, a new turn, an approval card, the confirmation
// step), like a terminal: opening the page lands on the newest part, and scrolling up to read stops following until
// the reader comes back to the bottom. The returned function jumps to the bottom and follows again, for a new entry
// the reader just added.
export function followBottom(el: Element): () => void {
  const doc = document.scrollingElement || document.documentElement;
  let follow = true;
  const stop = () => { observer.disconnect(); window.removeEventListener('scroll', onScroll); };
  const onScroll = () => { if (!el.isConnected) return stop(); follow = doc.scrollHeight - doc.scrollTop - doc.clientHeight < 80; };
  const observer = new ResizeObserver(() => { if (!el.isConnected) return stop(); if (follow) doc.scrollTop = doc.scrollHeight; });
  observer.observe(el);
  window.addEventListener('scroll', onScroll, { passive: true });
  return () => { follow = true; doc.scrollTop = doc.scrollHeight; };
}

// A run started on a page (connect, fetch, publish, cleanup) is followed like the run page: the window jumps to the
// bottom and keeps up while the run grows, until the reader scrolls up. One follower per output box.
const followers = new WeakMap<Element, () => void>();
export function followRun(out: Element | null) {
  if (!out) return;
  let toBottom = followers.get(out);
  if (!toBottom) { toBottom = followBottom(out); followers.set(out, toBottom); }
  toBottom();
}
