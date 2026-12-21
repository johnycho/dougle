import { useState, type FormEvent } from 'react';
import { api, errorCode, message, type Err } from '../lib/api';

type Agent = 'claude' | 'codex';
const LABELS = { claude: 'Claude Code', codex: 'Codex' };
interface Preferences {
  agent: Agent;
  models: Partial<Record<Agent, string>>;
  model_options?: Record<Agent, string[]>;
  available: Record<Agent, boolean>;
  agent_locked: boolean;
}

export function AgentSettings({ current }: { current?: Agent }) {
  const [saved, setSaved] = useState<Preferences>();
  const [agent, setAgent] = useState<Agent>('claude');
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState('');

  function update(settings: Preferences) {
    setSaved(settings);
    setAgent(settings.agent);
    setModel(settings.models[settings.agent] || '');
  }

  async function load() {
    setBusy(true);
    setError('');
    setConfirmation('');
    try { update(await api<Preferences>('/api/agent-settings')); }
    catch (e) { setError(message(errorCode(e as Err))); }
    finally { setBusy(false); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    setConfirmation('');
    try {
      update(await api<Preferences>('/api/agent-settings', { body: { agent, model: model.trim() } }));
      setConfirmation('저장했습니다. 새 작업부터 적용됩니다.');
    } catch (e) { setError(message(errorCode(e as Err))); }
    finally { setBusy(false); }
  }

  const active = saved?.agent ?? current;
  const options = saved?.model_options?.[agent] ?? [];
  return (
    <details className="foot-card agent-settings" onToggle={ev => { if (ev.currentTarget.open) void load(); }}>
      <summary><span>에이전트·모델 설정</span>{active && <small>{LABELS[active]}</small>}</summary>
      {saved ? (
        <form onSubmit={save}>
          <label>에이전트
            <select value={agent} disabled={busy || saved.agent_locked} onChange={ev => {
              const selected = ev.target.value as Agent;
              setAgent(selected);
              setModel(saved.models[selected] || '');
              setConfirmation('');
            }}>
              {(Object.keys(LABELS) as Agent[]).map(name => (
                <option key={name} value={name} disabled={!saved.available[name]}>
                  {LABELS[name]}{saved.available[name] ? '' : ' · CLI 없음'}
                </option>
              ))}
            </select>
          </label>
          {saved.agent_locked && <small>이 GUI의 에이전트는 실행 옵션으로 지정됐습니다.</small>}
          <label>모델
            <input value={model} disabled={busy} onChange={ev => { setModel(ev.target.value); setConfirmation(''); }}
              placeholder="CLI 기본 모델" maxLength={128} list={options.length ? 'agent-models' : undefined} />
          </label>
          {options.length > 0 && <datalist id="agent-models">{options.map(id => <option key={id} value={id} />)}</datalist>}
          <small>목록에서 고르거나 모델 ID를 입력하세요. 비워 두면 CLI 기본 모델을 사용합니다.</small>
          <button type="submit" className="mini" disabled={busy || !saved.available[agent]}>저장</button>
        </form>
      ) : busy ? <small>설정을 확인하고 있습니다…</small> : null}
      {error && <small role="alert">{error}</small>}
      {confirmation && <small role="status">{confirmation}</small>}
    </details>
  );
}
