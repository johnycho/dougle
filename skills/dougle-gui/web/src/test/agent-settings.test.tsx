import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentSettings } from '../components/AgentSettings';
import { api } from '../lib/api';

vi.mock('../lib/api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/api')>(), api: vi.fn() }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const initial = {
  agent: 'claude', models: { claude: 'sonnet', codex: 'gpt-test' },
  model_options: { claude: ['sonnet'], codex: ['gpt-test', 'gpt-new'] },
  available: { claude: true, codex: true }, agent_locked: false,
};

it('loads saved models per agent and submits the selected model', async () => {
  vi.mocked(api).mockResolvedValueOnce(initial).mockResolvedValueOnce({
    ...initial, agent: 'codex', models: { ...initial.models, codex: 'gpt-new' },
  });
  const onUpdate = vi.fn();
  const { container } = render(<AgentSettings onUpdate={onUpdate}>Claude Code</AgentSettings>);
  const settings = container.querySelector('details')!;
  settings.open = true;
  const agent = await screen.findByRole('combobox', { name: '에이전트' });
  const model = screen.getByLabelText('모델') as HTMLInputElement;
  expect(model.value).toBe('sonnet');
  fireEvent.change(agent, { target: { value: 'codex' } });
  expect(model.value).toBe('gpt-test');
  expect(Array.from(model.list?.options ?? [], option => option.value)).toEqual(['gpt-test', 'gpt-new']);
  fireEvent.change(model, { target: { value: 'gpt-new' } });
  fireEvent.click(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByRole('status')).toHaveProperty('textContent', '저장했습니다. 새 작업부터 적용됩니다.');
  expect(api).toHaveBeenLastCalledWith('/api/agent-settings', { body: { agent: 'codex', model: 'gpt-new' } });
  expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ agent: 'codex', models: { claude: 'sonnet', codex: 'gpt-new' } }));
});

it('keeps the pinned agent and shows a save failure without publishing a new selection', async () => {
  const onUpdate = vi.fn();
  vi.mocked(api).mockResolvedValueOnce({ ...initial, agent_locked: true, available: { claude: true, codex: false } })
    .mockRejectedValueOnce({ error: 'another_run_active' });
  const { container } = render(<AgentSettings onUpdate={onUpdate}>Claude Code</AgentSettings>);
  container.querySelector('details')!.open = true;
  const agent = await screen.findByRole('combobox', { name: '에이전트' });
  expect(agent).toHaveProperty('disabled', true);
  expect(screen.getByRole('option', { name: 'Codex · CLI 없음' })).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
  expect(onUpdate).toHaveBeenCalledTimes(1);
});
