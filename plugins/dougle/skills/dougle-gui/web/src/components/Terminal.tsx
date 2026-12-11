import type { Ref } from 'react';

// One line of a run's progress log. `kind` picks its colour: a tool call, an error, something skipped or refused,
// an approval or answer, the end of the run.
export type StepKind = 'tool' | 'err' | 'skip' | 'ok' | 'done';
export interface Step { kind: StepKind; tag: string; text: string; at?: number; title?: string }

// A terminal's clock: 14:05:09 in local time.
export function termClock(at: number): string {
  const d = new Date(at * 1000);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
}

// The progress log drawn as a terminal window: dark in both themes, monospace, the time and prompt dimmed, the kind
// of each line in its colour. Long lines wrap (nothing scrolls sideways); the log scrolls down as lines arrive.
export function Terminal({ steps, logRef }: { steps: Step[]; logRef?: Ref<HTMLDivElement> }) {
  return (
    <div className="term">
      <div className="term-bar" aria-hidden="true"><i /><i /><i /><span>dougle</span></div>
      <div className="steps" ref={logRef} role="log" aria-live="off">
        {steps.map((s, i) => (
          <div key={i} className={`line ${s.kind}`} title={s.title || undefined}>
            <span className="ts">{s.at ? termClock(s.at) : ''}</span><span className="ps">$</span>
            <span className="tag">{s.tag}</span>{s.text ? ` ${s.text}` : ''}
          </div>
        ))}
      </div>
    </div>
  );
}
