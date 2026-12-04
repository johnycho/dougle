// ---- router --------------------------------------------------------------
// `#/ask?q=…`, `#/topic/<key>/<claim>`, `#/run/<id>` and so on: the first part names the page, the rest its subject.
export interface Route { path: string; parts: string[]; params: URLSearchParams; section: string }
const SECTION: Record<string, string> = { topic: 'knowledge', source: 'sources', run: 'runs' };

export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const [path, query] = raw.split('?');
  const params = new URLSearchParams(query || '');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  // The side menu item that is lit for the page: a topic belongs to 지식, a source to 소스, a run to 작업 기록.
  const section = SECTION[parts[0]] || parts[0] || 'knowledge';
  return { path, parts, params, section };
}
