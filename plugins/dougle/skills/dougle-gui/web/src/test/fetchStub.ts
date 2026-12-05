import { vi } from 'vitest';

// A fake server for component tests: each route answers with canned JSON; every call is recorded.
export type Route = (body: unknown, url: string) => unknown;
export function stubFetch(routes: Record<string, Route | object>) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const fetch = vi.fn(async (relative: string, init: RequestInit = {}) => {
    const url = relative.replace(/^\.\//, '/');
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method: init.method || 'GET', body });
    const path = url.split('?')[0];
    const route = routes[path];
    if (route === undefined) return { ok: false, status: 404, json: async () => ({ error: 'not_found' }) };
    const data = typeof route === 'function' ? (route as Route)(body, url) : route;
    return { ok: true, status: 200, json: async () => data };
  });
  vi.stubGlobal('fetch', fetch);
  return calls;
}
