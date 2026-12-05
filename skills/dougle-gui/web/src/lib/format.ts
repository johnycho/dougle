export function when(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : d.toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
}
// A run's time in the run list and sent lines: month, day and time.
export const shortWhen = (seconds: number) => new Date(seconds * 1000).toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
export const clock = (at?: number | null) => at ? new Date(at * 1000).toLocaleTimeString('ko-KR', { hour12: false }) : '';
export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`;
}
export function sameRepo(a: string, b: string): boolean {
  const norm = (v: string) => String(v || '').trim().replace(/^https?:\/\//, '').replace(/\.git$/, '').replace(/\/+$/, '').toLowerCase();
  return !!norm(a) && norm(a) === norm(b);
}
// A source's title without its "S001 — " prefix.
export const sourceTitle = (title: string) => title.replace(/^S\d+\s*[—-]\s*/, '');
// A source's observed note, one line per date: "2026-11-04 (reload 2026-11-05 a1, 2026-11-06 b2)" gives the
// observation date, then the note in brackets split before each later full date.
export function observedLines(observed: string): string[] {
  const text = String(observed ?? '').trim();
  const m = /^([^(]*?)\s*\((.*)\)$/.exec(text);
  if (!m) return text ? [text] : [];
  const note = m[2].split(/[,;]\s*(?=\d{4}-\d{2}-\d{2})/).map(s => s.trim()).filter(Boolean);
  return [m[1], ...note].filter(Boolean);
}
