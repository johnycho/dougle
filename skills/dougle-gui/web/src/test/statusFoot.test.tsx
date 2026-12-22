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

describe('plugin status refresh', () => {
  it('checks once per minute and once for paired visibility and focus events', async () => {
    const calls = stubFetch(BASE);
    const checks = () => calls.filter(c => c.url === '/api/plugin').length;
    render(<StatusFoot />);
    await flush();
    expect(checks()).toBe(1);
    await wait(60000);
    expect(checks()).toBe(2);
    await wait(16000);
    fireEvent(document, new Event('visibilitychange'));
    fireEvent.focus(window);
    await flush();
    expect(checks()).toBe(3);
  });

  it('updates the badge even when account refresh fails', async () => {
    let version = '0.8.77';
    stubFetch({ ...BASE, '/api/whoami': () => {
      if (version !== '0.8.77') throw new Error('offline');
      return WHO;
    }, '/api/plugin': () => ({ installed: version, latest: version }) });
    render(<StatusFoot />);
    await flush();
    version = '0.8.78';
    await wait(60000);
    expect(button('plugin').textContent).toContain('v0.8.78');
  });
});

describe('agent status', () => {
  it.each([
    ['claude', 'claude-fable-5-2', 'Fable 5.2'],
    ['claude', 'opus', '버전 선택'],
    ['claude', 'claude-opus-5-5', 'Opus 5.5'],
    ['claude', 'claude-opus-5-5-20260101', 'Opus 5.5 (20260101)'],
    ['claude', 'claude-3-5-haiku-20241022', 'Haiku 3.5'],
    ['claude', 'custom-opus-5-5', '버전 선택'],
    ['codex', 'gpt-6.2-sol', 'gpt-6.2-sol'],
    ['codex', 'opus', 'opus'],
    ['codex', '', '모델 선택'],
  ])('shows %s model %s in both tables', async (agent, model, label) => {
    stubFetch({ ...BASE, '/api/config': { ...BASE['/api/config'], agent, agent_status: { ...WHO.claude, model,
      model_label: !model || label === '버전 선택' ? null : label } } });
    const { container } = render(<StatusFoot />);
    await flush();
    const tables = container.querySelectorAll('.agent-table');
    expect(tables.length).toBe(2);
    tables.forEach(table => {
      const row = table.parentElement!;
      expect(row.querySelector('.k')?.textContent).toBe('Agent');
      expect(row.querySelector('.dot.ok')).toBeTruthy();
      expect(row.children[0].className).toBe(row.matches('summary') ? 'k' : 'dot ok');
      expect(row.children[1].className).toBe(row.matches('summary') ? 'dot ok' : 'k');
      expect(table.nextElementSibling).toBeNull();
      expect(table.querySelector('.agent-model-row > :first-child')?.textContent).toBe('Model');
      expect(table.querySelector('.agent-model')?.textContent).toBe(label);
      expect(table.querySelector('.agent-model')?.getAttribute('title')).toBe(!model || label === '버전 선택' ? label : model);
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
    const initial = { agent: 'claude', slack: 'ok', models: {}, model_options: { claude: [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }], codex: [{ id: 'gpt-test', label: 'gpt-test' }] }, available: { claude: true, codex: true }, agent_locked: false,
      agent_status: { ...WHO.claude, model: null } };
    const saved = { ...initial, agent: 'codex', slack: 'unknown', models: { codex: 'gpt-test' },
      agent_status: { path: '/custom/codex', version: '0.121.0', model: 'gpt-test', model_label: 'gpt-test' } };
    const config = { ...BASE['/api/config'], agent: initial.agent, agent_status: initial.agent_status };
    const stale = later<typeof config>();
    let requests = 0;
    const calls = stubFetch({ ...BASE, '/api/config': () => ++requests === 1 ? config : stale.promise,
      '/api/agent-settings': body => (body as {agent?: string})?.agent === 'codex' ? saved : body
        ? { ...initial, models: { claude: 'claude-opus-5-5' }, agent_status: { ...WHO.claude, model: 'claude-opus-5-5', model_label: 'Opus 5.5' } } : initial });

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
    expect(disclosure.querySelector('.agent-model-row')?.textContent).toBe('Model' + row.querySelector('.agent-model')?.textContent);
    fireEvent.click(disclosure);
    await wait(20);
    const form = within(details);
    const agent = form.getByRole('combobox', { name: 'Agent' });
    const model = form.getByRole('combobox', { name: 'Model' });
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
    expect(disclosure.querySelector('.agent-model-row')?.textContent).toBe('Model' + row.querySelector('.agent-model')?.textContent);
    expect(slack.textContent).toBe('Slack확인 불가');
    expect(container.querySelector('#slack-connect')).toBeNull();
    expect(form.getByRole('status').textContent).toContain('새 작업부터 적용됩니다.');

    stale.resolve(config);
    await flush();
    expect(slack.textContent).toBe('Slack확인 불가');
    expect(row.querySelector('.agent-heading')?.textContent).toBe('Codex v0.121.0');
    expect(row.querySelector('.agent-model')?.textContent).toBe('gpt-test');
    fireEvent.change(agent, { target: { value: 'claude' } });
    expect(form.getByRole('button', { name: '저장' })).toHaveProperty('disabled', true);
    fireEvent.change(model, { target: { value: 'claude-opus-5-5' } });
    fireEvent.click(form.getByRole('button', { name: '저장' }));
    await flush();
    expect(row.querySelector('.agent-model')?.textContent).toBe('Opus 5.5');
    expect(disclosure.querySelector('.agent-model')?.textContent).toBe('Opus 5.5');
    expect(calls.filter(c => c.url === '/api/plugin')).toHaveLength(2);
    expect(slack.textContent).toBe('Slack연결됨');
    expect(container.querySelector('#slack-connect')).toBeNull();
    fireEvent.keyDown(model, { key: 'Escape' });
    expect(details.open).toBe(false);
    expect(panel.hidden).toBe(false);
    expect(document.activeElement).toBe(disclosure);
    fireEvent.keyDown(disclosure, { key: 'Escape' });
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(summary);
  });

  it('shows Codex approval settings and Slack status without a connector action', async () => {
    const calls = stubFetch({ ...BASE, '/api/whoami': { ...WHO, slack: 'unknown' },
      '/api/config': { ...BASE['/api/config'], agent: 'codex', approvals: true,
        agent_status: { path: '/custom/codex', version: '0.179.0', model: 'gpt-6.2-sol' } } });
    const { container } = render(<StatusFoot />);
    await flush();
    fireEvent.click(button('status-summary'));
    expect(container.querySelector('#auto-approve')).toBeTruthy();
    expect(container.querySelector('#slack-connect, #env-bot')).toBeNull();
    expect(container.querySelector('#status-panel a[href="#/slack"]')).toBeNull();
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
    const tone = path ? 'warn' : 'bad';
    expect(container.querySelector(`.agent-row > .dot.${tone} + .k + .agent-table`)).toBeTruthy();
    expect(container.querySelector(`#agent-settings summary > .k + .dot.${tone} + .agent-table`)).toBeTruthy();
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
    expect(button('aws-login').parentElement?.textContent).toContain('터미널에서 로그인 중');
    expect(button('aws-login').querySelector('.spin')).toBeTruthy();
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

describe.each(['claude', 'codex'])('%s Slack 상태', agent => {
  it('늦은 상태 응답이 실행 중 바꾼 자동 승인 설정을 되돌리지 않습니다', async () => {
    const cfg = { ...BASE['/api/config'], agent, approvals: true, auto_approve: false };
    const stale = later<typeof cfg>();
    let count = 0;
    stubFetch({ ...BASE, '/api/config': () => ++count === 1 ? cfg : stale.promise,
      '/api/approvals/auto': { auto_approve: true } });
    render(<StatusFoot />);
    await flush();
    await wait(60000);
    expect(count).toBe(2);
    const toggle = document.querySelector<HTMLInputElement>('#auto-approve')!;
    fireEvent.click(toggle);
    await flush();
    stale.resolve(cfg);
    await flush();
    expect(toggle.checked).toBe(true);
  });

  it.each([['ok', '연결됨'], ['missing', '연결 안 됨'], ['not_logged_in', '연결 안 됨'], ['unknown', '확인 불가']])(
    '두 상태 영역에 %s 결과만 표시합니다', async (slack, text) => {
      const calls = stubFetch({ ...BASE, '/api/config': { ...BASE['/api/config'], agent, approvals: true },
        '/api/whoami': { ...WHO, agent, slack }, '/api/approvals/auto': { auto_approve: true } });
      const { container } = render(<StatusFoot />);
      await flush();
      expect(container.querySelector('[data-k="Slack"]')?.textContent).toBe('Slack' + text);
      fireEvent.click(button('status-summary'));
      expect(container.querySelector('#slack-status')?.textContent).toBe('Slack' + text);
      expect(container.querySelector('#slack-status :is(button, a)')).toBeNull();
      fireEvent.click(button('auto-approve'));
      await flush();
      expect(posts(calls, '/api/approvals/auto')).toBe(1);
      expect(posts(calls, '/api/slack/connect')).toBe(0);
    });
});

describe('Dougle 업데이트', () => {
  const actions = ['plugin-summary-action', 'plugin-action'];
  const available = { installed: '1.0.0', latest: '1.0.1', update_available: true, plan: 'checked' };
  const expectProgress = (phase?: string) => {
    for (const id of actions) {
      const action = button(id);
      expect(action.disabled).toBe(!!phase);
      expect(action.getAttribute('aria-busy')).toBe(String(!!phase));
      expect(action.textContent).toBe('업데이트');
      expect(action.querySelector('.spin')).toBeNull();
      const status = action.previousElementSibling!;
      expect(status.getAttribute('role')).toBe('status');
      expect(!!status.querySelector('.spin')).toBe(!!phase);
      if (phase) {
        expect(status.firstChild).toBe(status.querySelector('.spin'));
        expect(status.textContent).toBe(`⏳ ${phase}`);
      }
    }
  };

  it('keeps both hourglasses through a dropped connection and the old instance until reload', async () => {
    const update = later<object>();
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    vi.stubGlobal('confirm', () => true);
    let polls = 0;
    const calls = stubFetch({ ...BASE, '/api/plugin': available, '/api/plugin/update': update.promise,
      '/api/gui/instance': () => {
        if (++polls === 1) throw new Error('offline');
        return { instance: polls === 2 ? 'old' : 'new' };
      } });
    render(<StatusFoot />);
    await flush();
    fireEvent.click(button('plugin-summary-action'));
    expectProgress('확인 중');
    await flush();
    expectProgress('업데이트 중');
    const icon = button('plugin-action').previousElementSibling?.querySelector('.spin');
    update.resolve({ restarting: true, instance: 'old', installed: '1.0.1', latest: '1.0.1' });
    await flush();
    await wait(3000);
    expectProgress('재시작 중');
    expect(button('plugin-action').previousElementSibling?.querySelector('.spin')).toBe(icon);
    expect(reload).not.toHaveBeenCalled();
    actions.forEach(id => fireEvent.click(button(id)));
    await wait(1500);
    expect(posts(calls, '/api/plugin/update')).toBe(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expectProgress('재시작 중');
  });

  it.each([false, true])('restores both actions after failure (restart timeout %s)', async restarting => {
    vi.stubGlobal('confirm', () => true);
    stubFetch({ ...BASE, '/api/plugin': available,
      '/api/plugin/update': () => {
        if (!restarting) throw new Error('offline');
        return { restarting, instance: 'old' };
      }, '/api/gui/instance': { instance: 'old' } });
    render(<StatusFoot />);
    await flush();
    fireEvent.click(button('plugin-action'));
    await flush();
    if (restarting) {
      expectProgress('재시작 중');
      await wait(60000);
    }
    expect(alert).toHaveBeenCalledWith(expect.stringContaining(restarting ? '재시작을 확인하지 못했습니다' : '상태를 확인하지 못했습니다'));
    expectProgress();
  });

  it.each(['claude', 'codex'])('confirms both targets once for %s', async agent => {
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', confirm);
    const state = { installed: '0.8.106', latest: '0.8.106', plan: 'checked', update_available: true,
      targets: { Claude: { installed: '0.8.106' }, Codex: { installed: '0.8.99', update_available: true } } };
    const calls = stubFetch({ ...BASE, '/api/config': { ...BASE['/api/config'], agent }, '/api/plugin': state,
      '/api/plugin/update': { targets: { Claude: { installed: '0.8.106', result: '업데이트 완료' },
        Codex: { installed: '0.8.99', result: '실패 /private/token', reason: 'verification' } } } });
    const { container } = render(<StatusFoot />);
    await flush();
    for (const selector of ['[data-k="Dougle"]', '#plugin']) {
      expect(container.querySelector(selector)?.textContent).toBe('Douglev0.8.99업데이트');
    }
    fireEvent.click(button('plugin-summary-action'));
    await flush();
    expect(button('status-panel').hidden).toBe(true);
    expect(posts(calls, '/api/plugin/update')).toBe(0);
    fireEvent.click(button('plugin-action'));
    fireEvent.click(button('plugin-summary-action'));
    await flush();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(confirm.mock.calls[1][0]).toBe('Dougle v0.8.99 → v0.8.106\n\n업데이트할까요? 필요하면 같은 주소에서 GUI를 다시 시작합니다.');
    expect(posts(calls, '/api/plugin/update')).toBe(1);
    expect(calls.filter(c => c.url === '/api/plugin?fresh=1')).toHaveLength(2);
    expect(calls.filter(c => c.url === '/api/plugin')).toHaveLength(3);
    expect(calls.find(c => c.url === '/api/plugin/update')?.body).toEqual({ plan: 'checked' });
    expect(alert).toHaveBeenCalledWith('Codex 업데이트 실패 · 설치 파일과 공식 배포본의 일치 여부를 확인하지 못했습니다.');
  });

  it.each([
    [{}, '설치 안 됨', '설치되어 있지 않습니다'],
    [{ Claude: { installed: null } }, '버전 미확인', '확인하지 못한'],
    [{ Codex: { result: '보호됨 · secret' } }, '보호됨', '보호된'],
    [{ Claude: { installed: '1.0.1' }, Codex: { result: '보호됨' } }, 'v1.0.1', '보호된'],
    [{ Claude: { installed: '1.0.2' }, Codex: { installed: '1.0.1' } }, 'v1.0.1', '다릅니다'],
    [{ Claude: { installed: '1.0.1' } }, 'v1.0.1', '최신 버전입니다'],
  ] as const)('reports status safely for %j', async (targets, label, notice) => {
    stubFetch({ ...BASE, '/api/plugin': { targets, latest: '1.0.1' } });
    render(<StatusFoot />);
    await flush();
    expect(button('plugin').textContent).toBe('Dougle' + label + '업데이트');
    fireEvent.click(button('plugin-action'));
    await flush();
    expect(alert).toHaveBeenCalledWith(expect.stringContaining(notice));
    expect(alert).not.toHaveBeenCalledWith(expect.stringMatching(/Claude|Codex|secret/));
  });

  it('uses a single version for restart and completion', async () => {
    const state = { latest: '0.8.106', targets: { Claude: { installed: '0.8.106' }, Codex: { installed: '0.8.106' } } };
    vi.stubGlobal('confirm', vi.fn(() => true));
    stubFetch({ ...BASE, '/api/plugin': { ...state, restart_needed: true }, '/api/plugin/update': state });
    render(<StatusFoot />);
    await flush();
    fireEvent.click(button('plugin-action'));
    await flush();
    expect(confirm).toHaveBeenCalledWith('Dougle v0.8.106\n\nGUI를 다시 시작할까요?');
    expect(alert).toHaveBeenCalledWith('Dougle v0.8.106 · 업데이트를 완료했습니다.');
  });
});
