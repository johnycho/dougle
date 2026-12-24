import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RunBox } from '../components/RunBox';
import { stubFetch } from './fetchStub';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

class Stream {
  static current: Stream;
  onmessage?: (event: { data: string }) => void;
  end?: () => void;
  constructor() { Stream.current = this; }
  addEventListener(name: string, fn: () => void) { if (name === 'end') this.end = fn; }
  close() {}
  send(...events: object[]) {
    act(() => { for (const event of events) this.onmessage?.({ data: JSON.stringify(event) }); });
  }
}

const first = 'abcdef123456';
const second = '123456abcdef';
async function open() {
  vi.stubGlobal('EventSource', Stream);
  const run = { kind: 'ask', phase: 'run', status: 'running', created: 1796800000 };
  stubFetch({
    ['/api/runs/' + first]: { ...run, id: first },
    ['/api/runs/' + second]: { ...run, id: second },
  });
  const view = render(<RunBox runId={first} />);
  await act(async () => {});
  return { stream: Stream.current, view };
}

const rows = () => [...document.querySelectorAll<HTMLElement>('.steps > .line')];
const states = () => rows().map(row => row.dataset.toolStatus);
const detail = 'rg -n "task|stage" src/feature.ts';
const call = (tool_seq: number, tool_status: string, extra = {}) =>
  ({ kind: 'tool', name: 'Bash', detail, tool_seq, tool_status, ...extra });

it('keeps one row per concurrent call, updates in place and ignores replayed SSE events', async () => {
  const { stream } = await open();
  const start = call(1, 'running', { seq: 1, at: 1796800000 });
  const note = { kind: 'tool', name: '조사', detail: '대상을 확인합니다.', seq: 2 };
  const other = call(2, 'running', { seq: 3 });
  stream.send(start, note, other);
  const [original] = rows();
  const clock = original.querySelector('.ts')?.textContent;
  expect(states()).toEqual(['running', undefined, 'running']);
  expect(original.textContent).toContain('진행 중');
  const empty = call(2, 'empty', { seq: 4 });
  stream.send(empty, call(1, 'error', { seq: 5, kind: 'stderr', detail: detail + ' · 파일 없음', at: 1796800010 }));
  stream.send(start, note, other, empty, call(3, 'running', { seq: 6 }), call(3, 'success', { seq: 7 }));
  expect(states()).toEqual(['error', undefined, 'empty', 'success']);
  expect(rows()[0]).toBe(original);
  expect(original.querySelector('.ts')?.textContent).toBe(clock);
  expect(original.textContent).toContain(detail + ' · 파일 없음 실패');
  expect(rows()[1].textContent).toContain('대상을 확인합니다.');
  expect(rows()[2].textContent).toContain('검색 결과 없음');
  expect(rows()[3].textContent).toBe('$Bash ' + detail);
});

it.each(['stderr', 'tool_error'])('pairs historical summaries and %s failures without inventing commands', async kind => {
  const { stream } = await open();
  const summary = 'rg · 파일 검색 · 로컬 지식';
  const old = (n: number, suffix: string) => ({ kind: 'tool', name: 'Bash #' + n, detail: summary + ' ' + suffix });
  stream.send(old(6, '시작'), old(7, '시작'), old(7, '성공'),
    { kind, text: 'Bash #6 · ' + summary + ' 실패 · 권한이 없습니다.' },
    old(8, '시작'), old(8, '성공'), old(9, '시작'), old(10, '성공'),
    { kind: 'stderr', text: '자동화 · 전송을 건너뛰었습니다.' }, { kind: 'exit', status: 'done' });
  expect(states()).toEqual(['error', 'success', 'success', 'missing', 'success', undefined, undefined]);
  expect(rows()[0].textContent).toContain('Bash ' + summary + ' · 권한이 없습니다. 실패');
  expect(rows()[3].textContent).toContain('결과 미확인');
  expect(rows()[5].textContent).toContain('자동화 · 전송을 건너뛰었습니다.');
  expect(rows()[6].textContent).toContain('종료');
  expect(document.querySelector('.steps')?.textContent).not.toMatch(/#\d|rg -n|시작/);
});

it.each([true, false])('preserves safe input and automatic approval details for structured_reply=%s', async structured_reply => {
  const { stream } = await open();
  const github = JSON.stringify({ method: 'GET', path: 'repos/example/ui/contents/src/router.ts?ref=' + 'ab'.repeat(20) });
  const commands = [
    ['Bash', "/bin/zsh -lc 'cd ~/.local/share/tools/skills && cat alpha/SKILL.md beta/SKILL.md'"],
    ['Codex Bash', `/bin/zsh -lc "cd ~/repos/ui && sed -n '165,260p' src/router.ts && sed -n '75,140p' src/view/User.vue && rg -n 'getRoleOptions|WORKER' src/view/User.vue"`],
    ['Read', 'src/' + 'nested/'.repeat(80) + 'target.kt'],
    ['Grep', '{"pattern":"hasFlag","glob":"**/*.kt"}'],
    ['GitHub API', github],
    ['Bash', 'git -C ~/repos/web show main:src/app.ts'],
    ['execute_sql', 'SELECT status FROM tasks WHERE id = ?'],
    ['slack_search', '{"channel":"test","query":"[가림]"}'],
    ['mcp__custom__inspect', '{"input":{"fields":["<img src=x onerror=alert(1)>","status"]}}'],
    ['execute_sql', ''],
  ];
  stream.send({ kind: 'approval_auto', tool: 'GitHub API', reason: 'auto', detail: github, structured_reply });
  for (const [index, [name, input]] of commands.entries()) {
    const args = { structured_reply, name: name + ' #' + (index + 1), detail: input, text: 'private-result', input: 'private-input' };
    stream.send(call(index + 1, 'running', args), call(index + 1, 'success', args));
  }
  const [approval, ...tools] = rows();
  expect(approval.textContent).toContain('자동 허용 (승인 묻지 않기) GitHub API ' + github);
  expect(tools).toHaveLength(commands.length);
  commands.forEach(([name, input], i) => {
    expect(tools[i].querySelector('.tag')?.textContent).toBe(name);
    expect(tools[i].textContent).toBe('$' + [name, input].filter(Boolean).join(' '));
  });
  expect(document.querySelector('.steps img')).toBeNull();
  expect(document.querySelector('.steps')?.innerHTML).not.toMatch(/private-|#\d+/);
});

it('keeps orphan completions, non-tool errors and unresolved calls visible and isolates run changes', async () => {
  const { stream, view } = await open();
  stream.send(call(2, 'error', { kind: 'tool_error', detail: 'DB 조회 · 조회 결과 누락' }),
    call(2, 'running'), call(3, 'running'), { kind: 'tool_error', text: 'permission denied' },
    { kind: 'stderr', text: '별도 오류' }, call(0, 'running'), call(0, 'running'));
  await act(async () => stream.end?.());
  expect(states()).toEqual(['error', 'missing', undefined, undefined, undefined, undefined]);
  expect(rows()[0].textContent).toContain('DB 조회 · 조회 결과 누락 실패');
  expect(rows()[2].textContent).toContain('건너뜀');
  expect(rows()[3].textContent).toContain('별도 오류');
  await act(async () => view.rerender(<RunBox runId={second} />));
  stream.send(call(3, 'success'));
  Stream.current.send(call(2, 'running', { name: 'Read', detail: 'README.md' }));
  expect(states()).toEqual(['running']);
  expect(rows()[0].textContent).toContain('Read README.md');
});

it.each([true, false])('keeps private permission inputs out of resolved approval rows for structured_reply=%s', async structured_reply => {
  const { stream } = await open();
  const summary = 'custom_tool · {"path":"src/model.ts","body":"[가림]"}';
  const approval = { kind: 'approval', id: 'a', tool: 'custom_tool', summary, detail: 'private-body', structured_reply, seq: 12 };
  stream.send(approval);
  expect(document.querySelector('.approval pre')?.textContent).toBe('private-body');
  stream.send({ kind: 'approval_done', id: 'a', decision: 'allow', seq: 13, structured_reply }, approval);
  expect(document.querySelector('.approval')).toBeNull();
  expect(rows()).toHaveLength(1);
  expect(rows()[0].textContent).toContain(summary + ' → 허용');
  expect(rows()[0].outerHTML).not.toContain('private-body');
});

it('shows server-reported missing results once, even after a reconnect during a retry', async () => {
  const { stream } = await open();
  const old = { kind: 'tool', name: 'Codex Bash #6', detail: 'git log 시작', seq: 1 };
  const done = { kind: 'tool', name: 'Codex Bash #6', detail: 'git log 성공', seq: 2 };
  const retry = call(7, 'running', { seq: 3 });
  stream.send(old, done, retry, old, done, retry);
  const message = detail + ' · 도구 완료 기록이 없습니다.';
  stream.send(call(7, 'error', { seq: 4, detail: message, kind: 'tool_error', text: 'Bash · ' + message }));
  expect(states()).toEqual(['success', 'error']);
  expect(rows()[0].textContent).toBe('$Codex Bash git log');
  expect(rows()[1].textContent).toBe('$Bash ' + message + ' 실패');
});

it('keeps successful calls in the same inline format as the sharing terminal', async () => {
  const { stream } = await open();
  const args = { at: 1796800000, detail: 'git show ' + 'a'.repeat(360) };
  stream.send(call(1, 'running', args), call(1, 'success', args));
  const [row] = rows();
  expect(row.textContent).toBe(row.querySelector('.ts')!.textContent + '$Bash ' + args.detail);
  expect(row.querySelector('.tool-status')).toBeNull();
  expect(row.lastChild?.nodeType).toBe(Node.TEXT_NODE);
  const css = (await import('../app.css?raw')).default;
  expect(css).not.toMatch(/\.steps [^{]*\[data-tool-status[^{}]*\{[^}]*display:\s*flex/);
});
