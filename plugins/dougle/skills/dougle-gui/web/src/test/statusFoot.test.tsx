import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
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

describe('agent status', () => {
  it.each([
    ['claude', 'claude-fable-5-2', 'Fable 5.2'],
    ['claude', 'opus', '버전 선택'],
    ['claude', 'claude-opus-5-5', 'Opus 5.5'],
    ['claude', 'claude-sonnet-4-20250514', 'Sonnet 4'],
    ['claude', 'claude-3-5-haiku-20241022', 'Haiku 3.5'],
    ['claude', 'custom-opus-5-5', '버전 선택'],
    ['codex', 'opus', 'opus'],
  ])('shows %s model %s in both tables', async (agent, model, label) => {
    stubFetch({ ...BASE, '/api/config': { ...BASE['/api/config'], agent, agent_status: { ...WHO.claude, model } } });
    const { container } = render(<StatusFoot />);
    await flush();
    const tables = container.querySelectorAll('.agent-table');
    expect(tables.length).toBe(2);
    tables.forEach(table => {
      expect(table.previousElementSibling?.textContent).toBe('Agent');
      expect(table.nextElementSibling).toBeNull();
      expect(table.querySelector('.agent-model')?.textContent).toBe(label);
      expect(table.querySelector('.agent-model')?.getAttribute('title')).toBe(label === '버전 선택' ? label : model);
    });
  });

  it('opens settings directly from the summary table and closes them independently', async () => {
    stubFetch({ ...BASE, '/api/agent-settings': { agent: 'claude', models: {}, available: { claude: true } } });
    const { container } = render(<StatusFoot />);
    await flush();
    const shortcut = within(container).getByRole('button', { name: /Agent 설정/ });
    const panel = container.querySelector<HTMLElement>('#status-panel')!;
    const details = panel.querySelector('details')!;
    fireEvent.click(shortcut);
    await wait(20);
    expect(panel.hidden).toBe(false);
    expect(details.open).toBe(true);
    expect(shortcut.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(details.querySelector('.agent-model')!);
    await wait(20);
    expect(details.open).toBe(false);
    expect(panel.hidden).toBe(false);
    expect(shortcut.getAttribute('aria-expanded')).toBe('false');
  });

  it('integrates settings into the status panel and updates the same rows when a save succeeds', async () => {
    const initial = { agent: 'claude', slack: 'ok', models: {}, model_options: { claude: ['claude-opus-5-5'], codex: ['gpt-test'] }, available: { claude: true, codex: true }, agent_locked: false,
      agent_status: { ...WHO.claude, model: null } };
    const saved = { ...initial, agent: 'codex', slack: 'configured', models: { codex: 'gpt-test' },
      agent_status: { path: '/custom/codex', version: '0.121.0', model: 'gpt-test' } };
    const config = { ...BASE['/api/config'], agent: initial.agent, agent_status: initial.agent_status };
    const stale = later<typeof config>();
    let requests = 0;
    stubFetch({ ...BASE, '/api/config': () => ++requests === 1 ? config : stale.promise,
      '/api/agent-settings': body => (body as {agent?: string})?.agent === 'codex' ? saved : body
        ? { ...initial, models: { claude: 'claude-opus-5-5' }, agent_status: { ...WHO.claude, model: 'claude-opus-5-5' } } : initial });

    const { container } = render(<StatusFoot />);
    await flush();
    const row = container.querySelector('[data-k="agent"]')!;
    const slack = container.querySelector('[data-k="Slack"]')!;
    const summary = container.querySelector<HTMLElement>('#status-summary')!;
    const panel = container.querySelector<HTMLElement>('#status-panel')!;
    const details = panel.querySelector('details')!;
    const disclosure = details.querySelector('summary')!;
    const card = details.closest('.foot-card')!;
    expect(card.previousElementSibling?.id).toBe('plugin');
    expect(card.nextElementSibling?.querySelector('#env-store')).toBeTruthy();
    expect(row.querySelector('.agent-heading')?.textContent).toBe('Claude v2.0.0');
    expect(row.querySelector('.agent-model')?.textContent).toBe('버전 선택');
    expect(row.getAttribute('title')).toBe(WHO.claude.path);

    fireEvent.keyDown(summary, { key: 'Enter' });
    expect(panel.hidden).toBe(false);
    expect(disclosure.querySelector('.agent-heading')?.textContent).toBe(row.querySelector('.agent-heading')?.textContent);
    expect(disclosure.querySelector('.agent-model-row')?.textContent).toBe('모델' + row.querySelector('.agent-model')?.textContent);
    fireEvent.click(disclosure);
    await wait(20);
    const form = within(details);
    const agent = form.getByRole('combobox', { name: 'Agent' });
    const model = form.getByRole('combobox', { name: '모델' });
    await wait(60000);
    expect(requests).toBe(2);

    fireEvent.change(agent, { target: { value: 'codex' } });
    fireEvent.change(model, { target: { value: 'gpt-test' } });
    fireEvent.click(form.getByRole('button', { name: '저장' }));
    await flush();
    expect(row.querySelector('.agent-heading')?.textContent).toBe('Codex v0.121.0');
    expect(row.querySelector('.agent-model')?.textContent).toBe('gpt-test');
    expect(row.getAttribute('title')).toBe('/custom/codex');
    expect(disclosure.querySelector('.agent-heading')?.textContent).toBe(row.querySelector('.agent-heading')?.textContent);
    expect(disclosure.querySelector('.agent-model-row')?.textContent).toBe('모델' + row.querySelector('.agent-model')?.textContent);
    expect(slack.textContent).toBe('Slack전송 설정됨');
    expect(container.querySelector('#slack-connect')).toBeNull();
    expect(form.getByRole('status').textContent).toContain('새 작업부터 적용됩니다.');

    stale.resolve(config);
    await flush();
    expect(slack.textContent).toBe('Slack전송 설정됨');
    expect(row.querySelector('.agent-heading')?.textContent).toBe('Codex v0.121.0');
    expect(row.querySelector('.agent-model')?.textContent).toBe('gpt-test');
    fireEvent.change(agent, { target: { value: 'claude' } });
    expect(form.getByRole('button', { name: '저장' })).toHaveProperty('disabled', true);
    fireEvent.change(model, { target: { value: 'claude-opus-5-5' } });
    fireEvent.click(form.getByRole('button', { name: '저장' }));
    await flush();
    expect(row.querySelector('.agent-model')?.textContent).toBe('Opus 5.5');
    expect(disclosure.querySelector('.agent-model')?.textContent).toBe('Opus 5.5');
    expect(slack.textContent).toBe('Slack연결됨');
    expect(button('slack-connect').textContent).toBe('재연결');
    fireEvent.keyDown(model, { key: 'Escape' });
    expect(details.open).toBe(false);
    expect(panel.hidden).toBe(false);
    expect(document.activeElement).toBe(disclosure);
    fireEvent.keyDown(disclosure, { key: 'Escape' });
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(summary);
  });

  it('shows browser delivery setup on Codex without launching a Claude connector or a plugin update', async () => {
    const calls = stubFetch({ ...BASE, '/api/whoami': { ...WHO, slack: 'setup' },
      '/api/config': { ...BASE['/api/config'], agent: 'codex', approvals: true,
        agent_status: { path: '/custom/codex', version: '0.179.0', model: 'gpt-6.2-sol' } } });
    const { container } = render(<StatusFoot />);
    await flush();
    fireEvent.click(button('status-summary'));
    expect(container.querySelector('#auto-approve, #slack-connect, #env-bot')).toBeNull();
    expect(container.querySelector('#status-panel a[href="#/slack"]')?.textContent).toBe('개인 전송 설정 안내');
    fireEvent.click(button('plugin-action'));
    expect(calls.some(c => c.url.includes('/api/bot') || c.method === 'POST')).toBe(false);
  });

  it.each([
    [null, 'CLI 없음'],
    ['/custom/codex', '알 수 없음'],
  ])('shows the correct detection failure for path %s', async (path, label) => {
    stubFetch({ ...BASE, '/api/config': { ...BASE['/api/config'], agent: 'codex',
      agent_status: { path, version: null, model: null } } });
    const { container } = render(<StatusFoot />);
    await flush();
    expect(container.querySelector('[data-k="agent"] .agent-version')?.textContent).toBe(label);
  });
});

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

describe('Dougle 업데이트', () => {
  it.each(['claude', 'codex'])('confirms both targets once for %s', async agent => {
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', confirm);
    const state = { installed: '1.0.0', latest: '1.0.1', plan: 'checked', update_available: true,
      targets: { Claude: { installed: '1.0.0', update_available: true }, Codex: { installed: '1.0.1' } } };
    const calls = stubFetch({ ...BASE, '/api/config': { ...BASE['/api/config'], agent }, '/api/plugin': state,
      '/api/plugin/update': { targets: { Claude: { installed: '1.0.0', result: '실패' }, Codex: { installed: '1.0.1', result: '최신' } } } });
    const { container } = render(<StatusFoot />);
    await flush();
    expect(container.querySelectorAll('#plugin button')).toHaveLength(1);
    expect(button('plugin-action').textContent).toBe('업데이트');
    expect(container.querySelector('#plugin')?.textContent).toContain('Codexv1.0.1 · 최신');
    fireEvent.click(button('plugin-action'));
    await flush();
    expect(posts(calls, '/api/plugin/update')).toBe(0);
    fireEvent.click(button('plugin-action'));
    fireEvent.click(button('plugin-action'));
    await flush();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(confirm.mock.calls[1][0]).toMatch(/Claude.*1.0.0.*1.0.1\nCodex/);
    expect(posts(calls, '/api/plugin/update')).toBe(1);
    expect(calls.find(c => c.url === '/api/plugin/update')?.body).toEqual({ plan: 'checked' });
    expect(alert).toHaveBeenCalledWith(expect.stringMatching(/Claude.*실패\nCodex.*최신/));
  });
});
