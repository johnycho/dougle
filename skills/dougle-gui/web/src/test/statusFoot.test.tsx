import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StatusFoot } from '../components/StatusFoot';
import { stubFetch } from './fetchStub';

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); vi.stubGlobal('alert', vi.fn()); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

const WHO = { gh: 'me', gh_accounts: ['me'], aws: null, aws_login: 'saml2aws login --force', slack: 'missing',
  claude: { path: '/usr/local/bin/claude', version: '2.0.0' } };
const BASE = {
  '/api/whoami': WHO,
  '/api/config': { store: '/Users/me/.dougle', approvals: false },
  '/api/plugin': { installed: '0.8.77', latest: '0.8.77' },
  '/api/bot': { bot: { installed: false } },
  '/api/overview': { exists: false },
};

// A server answer that arrives only when the test says so.
function later<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
const posts = (calls: { url: string; method: string }[], url: string) => calls.filter(c => c.method === 'POST' && c.url === url).length;

describe('AWS 로그인 button', () => {
  it('locks before the request goes out, so a second press sends nothing and opens no second window', async () => {
    const answer = later<object>();
    let state = 'running';
    const calls = stubFetch({ ...BASE, '/api/aws/login': (body: unknown) => (body === undefined ? { login: state } : answer.promise) });
    render(<StatusFoot />);
    await flush();
    fireEvent.click(button('aws-login'));
    expect(button('aws-login').disabled).toBe(true);
    expect(button('aws-login').textContent).toContain('터미널에서 로그인 중');
    fireEvent.click(button('aws-login'));
    await flush();
    expect(posts(calls, '/api/aws/login')).toBe(1);

    answer.resolve({ command: 'saml2aws login --force', already: false, login: 'running' });
    await flush();
    await wait(4000);
    expect(button('aws-login').disabled).toBe(true);
    // The window was left open after a failure: the poll ends, the button unlocks, and a retry can be sent.
    state = 'kept';
    await wait(4000);
    expect(alert).toHaveBeenCalledWith(expect.stringContaining('그 창에서 다시 실행합니다'));
    expect(button('aws-login').disabled).toBe(false);
  });

  it('unlocks when the request fails', async () => {
    const calls = stubFetch({ ...BASE });
    render(<StatusFoot />);
    await flush();
    fireEvent.click(button('aws-login'));
    expect(button('aws-login').disabled).toBe(true);
    await flush();
    expect(posts(calls, '/api/aws/login')).toBe(1);
    expect(alert).toHaveBeenCalled();
    expect(button('aws-login').disabled).toBe(false);
    expect(button('aws-login').textContent).toBe('로그인');
  });

  it('unlocks when the poll ends even if the refresh after it fails', async () => {
    // whoami answers the first load and the poll; the refresh after the poll never answers.
    let seen = 0;
    stubFetch({ ...BASE, '/api/whoami': () => (++seen >= 3 ? new Promise(() => {}) : WHO),
      '/api/aws/login': (body: unknown) => (body === undefined ? { login: 'error' } : { login: 'running' }) });
    render(<StatusFoot />);
    await flush();
    fireEvent.click(button('aws-login'));
    await flush();
    await wait(4000);
    expect(seen).toBe(3);
    expect(button('aws-login').disabled).toBe(false);
  });
});

describe('Slack 연결 button', () => {
  it('locks before the request goes out and unlocks when the window is done', async () => {
    const answer = later<object>();
    let state = 'running';
    const calls = stubFetch({ ...BASE, '/api/slack/connect': (body: unknown) => (body === undefined ? { connect: state } : answer.promise) });
    render(<StatusFoot />);
    await flush();
    fireEvent.click(button('slack-connect'));
    expect(button('slack-connect').disabled).toBe(true);
    fireEvent.click(button('slack-connect'));
    await flush();
    expect(posts(calls, '/api/slack/connect')).toBe(1);
    answer.resolve({ already: false, connect: 'running' });
    await wait(3000);
    expect(button('slack-connect').disabled).toBe(true);
    state = 'ok';
    await wait(3000);
    expect(button('slack-connect').disabled).toBe(false);
  });

  it('unlocks when the request fails', async () => {
    const calls = stubFetch({ ...BASE });
    render(<StatusFoot />);
    await flush();
    fireEvent.click(button('slack-connect'));
    await flush();
    expect(posts(calls, '/api/slack/connect')).toBe(1);
    expect(button('slack-connect').disabled).toBe(false);
  });
});
