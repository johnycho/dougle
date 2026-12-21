import { useLayoutEffect, useRef, useState } from 'react';
import { mount, scene } from '../../../../dougle-ask/assets/view.mjs';
import css from '../../../../dougle-ask/assets/view.css?raw';

export interface AskView {
  latest?: unknown;
}

export function Investigation({ view }: { view: AskView }) {
  const [open, setOpen] = useState(false);
  const element = useRef<HTMLDivElement>(null);
  const draw = useRef<ReturnType<typeof mount>>();
  const snapshot = view.latest;
  useLayoutEffect(() => {
    if (open && element.current && snapshot) {
      draw.current ??= mount(element.current, css);
      draw.current(snapshot);
    }
  }, [open, snapshot]);
  if (!snapshot) return null;
  return <div className="ask-view">
    <button type="button" className="primary" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? '조사 화면 접기' : '✦ 조사 화면 열기 ↗'}
    </button>
    <div hidden={!open} ref={element} />
  </div>;
}

export function acceptView(view: AskView, input: unknown) {
  try { view.latest = scene(input); }
  catch { /* An invalid visual must never replace evidence or hide the answer. */ }
}
