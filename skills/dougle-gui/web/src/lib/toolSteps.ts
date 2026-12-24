import type { Step } from '../components/Terminal';

export type ToolStatus = 'running' | 'success' | 'error' | 'empty';
export interface ToolEvent {
  kind: string;
  at?: number;
  name?: string;
  detail?: string;
  text?: string;
  tool_seq?: number;
  tool_status?: ToolStatus;
}

interface Update {
  key: string;
  tag: string;
  detail: string;
  status: ToolStatus;
}

const numbered = /^(.+?) #([1-9]\d*)$/;

// Older logs use a numbered label and a fixed Korean suffix. Leave unnumbered
// stage messages, arbitrary stderr and old command lines alone.
function legacy(event: ToolEvent): Update | undefined {
  let tag = event.name || '';
  let message = event.detail || '';
  if (event.kind !== 'tool') {
    const match = event.text?.match(/^(.+? #[1-9]\d*) · (.+)$/s);
    if (!match) return;
    [, tag, message] = match;
  }
  const label = numbered.exec(tag);
  if (!label) return;
  const key = 'legacy:' + tag;
  tag = label[1];
  const failure = message.match(/^(.+) 실패(?: · (.+))?$/s);
  if (failure) return { key, tag, status: 'error', detail: failure[1] + (failure[2] ? ' · ' + failure[2] : '') };
  if (event.kind !== 'tool') return;
  const match = message.match(/^(.+) (시작|성공|검색 결과 없음)$/s);
  if (!match) return;
  return { key, tag, detail: match[1], status: match[2] === '시작' ? 'running' : match[2] === '성공' ? 'success' : 'empty' };
}

function updateFor(event: ToolEvent): Update | undefined {
  const { tool_seq: seq, tool_status: status } = event;
  if (seq === undefined && status === undefined) return legacy(event);
  if (!seq || !Number.isSafeInteger(seq) || seq < 1 || !status || !['running', 'success', 'error', 'empty'].includes(status)) return;
  const name = (event.name || '도구').replace(/ #[1-9]\d*$/, '');
  return { key: String(seq), tag: name, status, detail: event.detail || '' };
}

// Without a call ID we cannot reliably pair two events, even for identical commands.
function untracked(event: ToolEvent): Step {
  if (event.kind === 'tool') return { kind: 'tool', tag: event.name || '도구', text: event.detail || '' };
  const text = event.text || event.detail || '';
  if (event.kind === 'stderr') return { kind: 'err', tag: '오류', text };
  const skipped = /permission|denied|can't be checked|requires approval|approve only/i.test(text);
  return skipped
    ? { kind: 'skip', tag: '건너뜀', title: text, text: '허용되지 않은 도구라 건너뜀 (다른 방법으로 다시 시도합니다)' }
    : { kind: 'err', tag: '도구 오류', text };
}

// A row stays at the time and position of its first event. Identical commands
// with different call numbers are independent, even when they overlap.
export class ToolSteps {
  private rows = new Map<string, Step>();

  record(event: ToolEvent, steps: Step[]) {
    const update = updateFor(event);
    if (!update) {
      steps.push({ at: event.at, ...untracked(event) });
      return;
    }
    const { key, tag, status, detail } = update;
    let row = this.rows.get(key);
    if (row && status === 'running' && row.toolStatus !== 'running') {
      // Old agents could restart numbering on a new turn. Modern IDs are run-wide.
      if (event.tool_seq !== undefined) return;
      row = undefined;
    }
    if (!row) {
      row = { at: event.at, kind: 'tool', tag, text: '' };
      this.rows.set(key, row);
      steps.push(row);
    }
    if (event.name) row.tag = tag;
    if (detail) row.text = detail;
    row.toolStatus = status;
    row.kind = status === 'error' ? 'err' : 'tool';
  }

  finish() {
    for (const row of this.rows.values()) {
      if (row.toolStatus === 'running') row.toolStatus = 'missing';
    }
  }
}
