import { useEffect, useState } from 'react';
import { KIND_LABEL, statusText } from '../lib/labels';
import { onActive, type ActiveRun } from '../lib/runs';
import { RunningText } from './ui';

// The running job in the side menu, with its open approval or question; the sidebar poll keeps it current.
export function ActiveRunLink() {
  const [active, setActive] = useState<ActiveRun | null>(null);
  useEffect(() => onActive(setActive), []);
  return (
    <div id="active-run">{active ? (
      <a href={`#/run/${active.id}`}>{`${KIND_LABEL[active.kind] ?? ''} `}{active.waiting ? <strong>{statusText('waiting')}</strong> : active.asking ? <strong>{statusText('asking')}</strong> : <RunningText />}</a>
    ) : null}</div>
  );
}
