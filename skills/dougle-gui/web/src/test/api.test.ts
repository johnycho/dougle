import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, captureToken, ERRORS, message } from '../lib/api';
import { stubFetch } from './fetchStub';

afterEach(() => vi.unstubAllGlobals());

describe('error messages', () => {
  it('maps every known code to its Korean message and names an unknown one', () => {
    expect(message('another_run_active')).toBe('다른 작업이 실행 중입니다. 끝난 뒤 다시 시도해 주세요.');
    expect(message('send_target_required')).toBe(ERRORS.send_target_required);
    expect(message('mystery')).toBe('요청을 처리하지 못했습니다 (mystery).');
    expect(Object.values(ERRORS).every(text => text.length > 0)).toBe(true);
  });
});

describe('api', () => {
  it('sends the token from the address once captured, and JSON bodies as POST', async () => {
    history.replaceState(null, '', '/#token=abc_DEF-1');
    captureToken();
    expect(location.hash).toBe('#/');
    const calls = stubFetch({ '/api/runs': { id: 'r' } });
    const fetch = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(await api('/api/runs', { body: { kind: 'ask' } })).toEqual({ id: 'r' });
    expect(calls[0]).toEqual({ url: '/api/runs', method: 'POST', body: { kind: 'ask' } });
    // Relative to the page's <base>, so the same build works at / and under /dougle/.
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('./api/runs');
    const init = fetch.mock.calls[0][1];
    expect(init.headers).toEqual({ 'X-Dougle-Token': 'abc_DEF-1', 'Content-Type': 'application/json' });
  });

  it('throws the server error code, with the missing Slack scope when given', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ error: 'missing_scope', needed: 'chat:write' }) })));
    await expect(api('/api/x')).rejects.toMatchObject({ message: 'missing_scope', needed: 'chat:write' });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 502, json: async () => { throw new Error('html'); } })));
    await expect(api('/api/x')).rejects.toMatchObject({ message: '502' });
  });
});
