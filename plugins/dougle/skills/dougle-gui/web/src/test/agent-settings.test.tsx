import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentSettings } from '../components/AgentSettings';
import { api } from '../lib/api';

vi.mock('../lib/api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/api')>(), api: vi.fn() }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function modelSelect() {
  return screen.getByRole<HTMLSelectElement>('combobox', { name: 'Model' });
}

const initial = {
  agent: 'claude', models: { claude: 'sonnet', codex: 'gpt-test' },
  model_options: {
    claude: [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-fable-5-2', label: 'Fable 5.2' }],
    codex: ['gpt-test', 'gpt-new'].map(id => ({ id, label: id })),
  },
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
  const agent = await screen.findByRole('combobox', { name: 'Agent' });
  const model = modelSelect();
  expect(container.querySelector('input, datalist')).toBeNull();
  expect(Array.from(model.options, option => option.text)).toEqual(['버전 선택', 'Opus 5.5', 'Fable 5.2']);
  expect(model.value).toBe('');
  expect(screen.getByRole('button', { name: '저장' })).toHaveProperty('disabled', true);
  fireEvent.change(agent, { target: { value: 'codex' } });
  expect(model.value).toBe('gpt-test');
  expect(Array.from(model.options, option => option.value)).toEqual(['gpt-test', 'gpt-new']);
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
  const agent = await screen.findByRole('combobox', { name: 'Agent' });
  expect(agent).toHaveProperty('disabled', true);
  expect(screen.getByRole('option', { name: 'Codex · CLI 없음' })).toHaveProperty('disabled', true);
  fireEvent.change(modelSelect(), { target: { value: 'claude-opus-5-5' } });
  fireEvent.click(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
  expect(modelSelect().disabled).toBe(false);
  fireEvent.change(modelSelect(), { target: { value: 'claude-fable-5-2' } });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(onUpdate).toHaveBeenCalledTimes(1);
});

it('offers no selectable version with no models and disables saving for a missing CLI', async () => {
  vi.mocked(api).mockResolvedValueOnce({ ...initial, models: {}, model_options: { claude: [] },
    available: { claude: false, codex: true } });
  const { container } = render(<AgentSettings onUpdate={vi.fn()}>Claude Code</AgentSettings>);
  container.querySelector('details')!.open = true;
  const agent = await screen.findByRole('combobox', { name: 'Agent' });
  const save = screen.getByRole('button', { name: '저장' });
  expect(save).toHaveProperty('disabled', true);
  expect(modelSelect().options).toHaveLength(1);
  fireEvent.change(agent, { target: { value: 'codex' } });
  expect(save).toHaveProperty('disabled', true);
  expect(screen.getByText(/선택할 모델이 없습니다/)).toBeTruthy();
  expect(Array.from(modelSelect().options, option => option.value)).toEqual(['']);
});

it('keeps unlisted saved IDs per agent, reloads on reopen and saves the selected version', async () => {
  const legacy = { id: 'claude-3-5-sonnet-20241022', label: 'Sonnet 3.5' };
  const saved = { ...initial, models: { ...initial.models, claude: legacy.id },
    model_options: { ...initial.model_options, claude: [...initial.model_options.claude, legacy] } };
  vi.mocked(api).mockResolvedValueOnce(saved).mockResolvedValueOnce(saved)
    .mockResolvedValueOnce({ ...initial, models: { ...saved.models, claude: 'claude-opus-5-5' } });
  const { container } = render(<AgentSettings onUpdate={vi.fn()}>Claude Code</AgentSettings>);
  const details = container.querySelector('details')!;
  details.open = true;
  const agent = await screen.findByRole('combobox', { name: 'Agent' });
  const model = modelSelect();
  expect(model.value).toBe('claude-3-5-sonnet-20241022');
  expect(Array.from(model.options, option => option.value)).toEqual(['claude-opus-5-5', 'claude-fable-5-2', 'claude-3-5-sonnet-20241022']);
  fireEvent.change(agent, { target: { value: 'codex' } });
  expect(model.value).toBe('gpt-test');
  expect(Array.from(model.options, option => option.value)).toEqual(['gpt-test', 'gpt-new']);
  fireEvent.keyDown(model, { key: 'Escape' });
  fireEvent.click(details.querySelector('summary')!);
  await waitFor(() => expect(model.value).toBe('claude-3-5-sonnet-20241022'));
  expect(api).toHaveBeenCalledTimes(2);
  fireEvent.change(model, { target: { value: 'claude-opus-5-5' } });
  fireEvent.click(screen.getByRole('button', { name: '저장' }));
  await screen.findByRole('status');
  expect(api).toHaveBeenLastCalledWith('/api/agent-settings', { body: { agent: 'claude', model: 'claude-opus-5-5' } });
  expect(Array.from(model.options, option => option.value)).toEqual(['claude-opus-5-5', 'claude-fable-5-2']);
});

it('requires explicit Codex selection without changing an unset model', async () => {
  vi.mocked(api).mockResolvedValueOnce({ ...initial, agent: 'codex', models: {} });
  const { container } = render(<AgentSettings onUpdate={vi.fn()}>Codex</AgentSettings>);
  container.querySelector('details')!.open = true;
  await screen.findByRole('combobox', { name: 'Model' });
  const model = modelSelect();
  expect(model.value).toBe('');
  expect(model.options[0]).toMatchObject({ text: '모델 선택', hidden: true, disabled: true });
  const save = screen.getByRole('button', { name: '저장' });
  expect(save).toHaveProperty('disabled', true);
  fireEvent.submit(container.querySelector('form')!);
  expect(api).toHaveBeenCalledTimes(1);
  fireEvent.change(model, { target: { value: 'gpt-new' } });
  expect(save).toHaveProperty('disabled', false);
});

it('preserves an explicitly saved Codex model outside the CLI list', async () => {
  vi.mocked(api).mockResolvedValueOnce({ ...initial, agent: 'codex', models: { codex: 'custom' },
    model_options: { ...initial.model_options, codex: [...initial.model_options.codex, { id: 'custom', label: 'custom' }] } });
  const { container } = render(<AgentSettings onUpdate={vi.fn()}>Codex</AgentSettings>);
  container.querySelector('details')!.open = true;
  await screen.findByRole('combobox', { name: 'Model' });
  expect(modelSelect().value).toBe('custom');
  expect(modelSelect().textContent).not.toContain('CLI 기본 모델');
});

it('distinguishes a dated version from the default and saves its exact ID', async () => {
  const dated = { id: 'claude-opus-5-5-20260101', label: 'Opus 5.5 (20260101)' };
  const saved = { ...initial, models: { claude: dated.id },
    model_options: { ...initial.model_options, claude: [...initial.model_options.claude, dated] } };
  vi.mocked(api).mockResolvedValueOnce(saved).mockResolvedValueOnce(saved);
  const { container } = render(<AgentSettings onUpdate={vi.fn()}>Claude Code</AgentSettings>);
  container.querySelector('details')!.open = true;
  await screen.findByRole('combobox', { name: 'Model' });
  const model = modelSelect();
  expect(model.value).toBe(dated.id);
  expect(screen.getByRole('option', { name: 'Opus 5.5' })).toHaveProperty('value', 'claude-opus-5-5');
  expect(screen.getByRole('option', { name: dated.label })).toHaveProperty('selected', true);
  fireEvent.click(screen.getByRole('button', { name: '저장' }));
  await screen.findByRole('status');
  expect(api).toHaveBeenLastCalledWith('/api/agent-settings', { body: { agent: 'claude', model: dated.id } });
});
