import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, errorCode, message, type Err } from '../lib/api';

export type Agent = 'claude' | 'codex';
export const AGENT_LABELS = { claude: 'Claude Code', codex: 'Codex' };
export function modelLabel(agent: Agent, id: string) {
  if (agent !== 'claude') return id;
  const versioned = /^claude-(opus|sonnet|haiku|fable)-(\d{1,2})(?:[-.](\d{1,2}))?(?:-\d{8})?$/.exec(id);
  const legacy = /^claude-(\d{1,2})(?:[-.](\d{1,2}))?-(opus|sonnet|haiku|fable)(?:-\d{8})?$/.exec(id);
  const family = versioned?.[1] || legacy?.[3];
  if (!family) return '';
  const name = family[0].toUpperCase() + family.slice(1);
  const major = versioned?.[2] || legacy?.[1];
  const minor = versioned?.[3] || legacy?.[2];
  return name + ' ' + major + (minor ? '.' + minor : '');
}

function selectable(agent: Agent, id = '') {
  return modelLabel(agent, id) ? id : '';
}

export interface AgentStatus {
  path: string | null;
  version: string | null;
  model: string | null;
}
export interface Preferences {
  agent: Agent;
  agent_status?: AgentStatus;
  models: Partial<Record<Agent, string>>;
  model_options?: Record<Agent, string[]>;
  available: Record<Agent, boolean>;
  agent_locked: boolean;
  slack?: string;
}

export function AgentSettings({ children, onUpdate, onOpenChange, label }: {
  children: ReactNode;
  onUpdate: (settings: Preferences) => void;
  onOpenChange?: (open: boolean) => void;
  label?: string;
}) {
  const [saved, setSaved] = useState<Preferences>();
  const [agent, setAgent] = useState<Agent>('claude');
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState('');

  const details = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (details.current?.open && !busy) details.current.scrollIntoView?.({ block: 'nearest' });
  }, [busy]);

  function update(settings: Preferences) {
    setSaved(settings);
    setAgent(settings.agent);
    setModel(selectable(settings.agent, settings.models[settings.agent]));
    onUpdate(settings);
  }

  async function load() {
    if (busy) return;
    setBusy(true);
    setError('');
    setConfirmation('');
    try { update(await api<Preferences>('/api/agent-settings')); }
    catch (e) { setError(message(errorCode(e as Err))); }
    finally { setBusy(false); }
  }

  const options = new Set((saved?.model_options?.[agent] || []).filter(id => selectable(agent, id)));
  const savedModel = selectable(agent, saved?.models[agent]);
  if (savedModel) options.add(savedModel);
  const needsModel = !options.has(model);
  const placeholder = agent === 'claude' ? '버전 선택' : '모델 선택';

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || needsModel) return;
    setBusy(true);
    setError('');
    setConfirmation('');
    try {
      update(await api<Preferences>('/api/agent-settings', { body: { agent, model } }));
      setConfirmation('저장했습니다. 새 작업부터 적용됩니다.');
    } catch (e) { setError(message(errorCode(e as Err))); }
    finally { setBusy(false); }
  }

  return (
    <details ref={details} id="agent-settings" className="agent-settings" onToggle={ev => {
      onOpenChange?.(ev.currentTarget.open);
      if (ev.currentTarget.open) void load();
    }}
      onKeyDown={ev => {
        if (ev.key !== 'Escape' || !ev.currentTarget.open || ev.defaultPrevented) return;
        ev.stopPropagation();
        ev.currentTarget.open = false;
        ev.currentTarget.querySelector('summary')?.focus();
      }}>
      <summary aria-label={label}>
        {children}
      </summary>
      {saved ? (
        <form onSubmit={save}>
          <label>Agent
            <select value={agent} disabled={busy || saved.agent_locked} onChange={ev => {
              const selected = ev.target.value as Agent;
              setAgent(selected);
              setModel(selectable(selected, saved.models[selected]));
              setError('');
              setConfirmation('');
            }}>
              {(Object.keys(AGENT_LABELS) as Agent[]).map(name => (
                <option key={name} value={name} disabled={!saved.available[name]}>
                  {AGENT_LABELS[name]}{saved.available[name] ? '' : ' · CLI 없음'}
                </option>
              ))}
            </select>
          </label>
          {saved.agent_locked && <small>실행 옵션으로 고정된 에이전트입니다.</small>}
          <label>Model
            <select value={model} disabled={busy} title={model || placeholder}
              onChange={ev => { setModel(ev.target.value); setConfirmation(''); setError(''); }}>
              {needsModel && <option value="" hidden disabled>{placeholder}</option>}
              {Array.from(options, id => <option key={id} value={id}>{modelLabel(agent, id)}</option>)}
            </select>
          </label>
          {agent === 'claude' && <small>사용 가능한 모델은 계정에 따라 다릅니다.</small>}
          {agent === 'codex' && !options.size && <small>선택할 모델이 없습니다. Codex CLI의 모델 목록을 확인해 주세요.</small>}
          <button type="submit" className="mini primary" disabled={busy || needsModel || !saved.available[agent]}>저장</button>
        </form>
      ) : busy ? <small>설정을 확인하고 있습니다…</small> : null}
      {error && <small role="alert">{error}</small>}
      {confirmation && <small role="status">{confirmation}</small>}
    </details>
  );
}
