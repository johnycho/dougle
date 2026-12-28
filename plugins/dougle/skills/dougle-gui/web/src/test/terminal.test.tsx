/// <reference types="vite/client" />
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import css from '../app.css?raw';
import runBox from '../components/RunBox.tsx?raw';
import { SendPanel } from '../components/SlackSend';
import { clampSize, DEFAULT_SIZE, MIN_SIZE, savedSize, savedWrap, SIZE_KEY, Terminal, WRAP_KEY, type Step } from '../components/Terminal';
import { COPY_SHOWN_MS, CopyButton } from '../components/ui';
import { stubFetch } from './fetchStub';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const rule = (selector: string) => css.split('\n').find(line => line.startsWith(`${selector} {`)) || '';
const LONG_DETAIL = 'git -C /Users/me/repos/rms-server log --oneline ' + 'x'.repeat(200);

describe('진행 과정 터미널', () => {
  it('draws each line as time, prompt, kind and text, in its colour class, with a window bar', () => {
    const steps: Step[] = [
      { kind: 'tool', tag: 'Bash', text: LONG_DETAIL, at: 1796800000 },
      { kind: 'err', tag: '도구 오류', text: 'not found' },
      { kind: 'skip', tag: '건너뜀', text: '권한 밖이라 건너뜀', title: 'permission denied' },
      { kind: 'ok', tag: '승인', text: 'Bash ls → 허용' },
      { kind: 'done', tag: '종료', text: '완료' },
    ];
    render(<Terminal steps={steps} />);
    expect(document.querySelectorAll('.term > .term-bar .term-dots i').length).toBe(3);
    const lines = [...document.querySelectorAll('.term .steps > .line')] as HTMLElement[];
    expect(lines.map(l => l.className)).toEqual(['line tool', 'line err', 'line skip', 'line ok', 'line done']);
    expect(lines.map(l => l.querySelector('.tag')?.textContent)).toEqual(['Bash', '도구 오류', '건너뜀', '승인', '종료']);
    expect(lines[0].querySelector('.ts')?.textContent).toMatch(/\d{2}:\d{2}:\d{2}/);
    expect(lines[0].querySelector('.ps')?.textContent).toBe('$');
    // Nothing is cut: the whole detail is in the line.
    expect(lines[0].textContent).toContain(LONG_DETAIL);
    expect(lines[2].title).toBe('permission denied');
    expect(document.querySelector('.steps')?.getAttribute('role')).toBe('log');
  });

  it('stays a dark terminal in both themes and wraps long lines by default', () => {
    expect(rule('.steps')).toMatch(/color: #e6edf3; background: #0d1117;.*overflow-y: auto; overflow-x: hidden;.*font: inherit/);
    expect(rule('.term')).toContain('background: #0d1117');
    expect(rule('.term')).toContain('font: 12px/var(--term-lh) ui-monospace');
    expect(rule('.steps div')).toContain('white-space: pre-wrap; overflow-wrap: anywhere');
    // The terminal's colours are fixed values, not theme variables, so a light page keeps it dark.
    for (const sel of ['.term', '.steps', '.steps .ts', '.steps .tool .tag', '.steps .err, .steps .err .tag', '.steps .skip', '.steps .ok .tag, .steps .done .tag']) {
      expect(rule(sel)).not.toMatch(/var\(--(?!term-|radius|gap)/);
    }
    expect(rule('.steps .err, .steps .err .tag')).toContain('#ff7b72');
  });

  it('is 120 columns by 30 lines at a 1.4 line height, about 1.72:1, and shrinks at the same shape', () => {
    // 120ch of the window's own monospace font plus the 12px side padding and the 1px border on each side.
    expect(rule('.term')).toMatch(/--term-lh: 1\.4; position: relative; width: var\(--term-w, calc\(120ch \+ 26px\)\); max-width: 100%; min-width: min\(calc\(40ch \+ 26px\), 100%\);/);
    // The log keeps 120 × 0.6em : 30 × 1.4em = 12:7 (1.71:1, the measured window is 860 × 499px, 1.72:1) at any width.
    expect(rule('.steps')).toMatch(/height: auto; aspect-ratio: 12 \/ 7; min-height: calc\(6 \* var\(--term-lh\) \* 1em \+ 16px\); max-height: 85vh;.*padding: 8px 12px;/);
    expect((120 * 0.6) / (30 * 1.4)).toBeCloseTo(12 / 7, 5);
    expect(Math.abs(12 / 7 - 860 / 499)).toBeLessThan(0.02);
    // A height chosen by hand replaces the shape.
    expect(rule('.term[data-sized="h"] .steps')).toBe('.term[data-sized="h"] .steps { height: var(--term-h); aspect-ratio: auto; }');
    expect(rule('.steps div')).toContain('padding: 0;');
    expect(DEFAULT_SIZE).toEqual({ w: 890, h: 520 });
    expect(DEFAULT_SIZE.w / DEFAULT_SIZE.h).toBeCloseTo(1.71, 2);
  });

  it('keeps the page gap (16px) above and below, like the other blocks', () => {
    expect(css).toMatch(/:root \{\n  --gap: 16px;/);
    expect(rule('.term')).toContain('margin: var(--gap) 0;');
    expect(rule('.panel')).toContain('margin-bottom: var(--gap);');
    // The corner grip sits inside the window, so it never covers what follows.
    expect(rule('.term-grip')).toMatch(/^\.term-grip \{ position: absolute; right: 0; bottom: 0;/);
    expect(rule('.term')).toMatch(/position: relative;.*overflow: hidden;/);
  });

  it("shows a run's answer whole on every screen: no height limit, no scroll box, no following its end", () => {
    const answer = css.split('\n').filter(line => /^\s*\.run \.answer \{/.test(line));
    expect(answer).toEqual(['.run .answer { max-height: none; overflow: visible; }']);
    expect(runBox).not.toMatch(/answerRef|answerAtBottom|scrollAnswer/);
    // Only the terminal keeps to its bottom while lines arrive.
    expect(runBox).toContain('stepsRef.current.scrollTop = stepsRef.current.scrollHeight');
  });

  it('is always open: no fold, no summary line', () => {
    render(<Terminal steps={[{ kind: 'tool', tag: 'Bash', text: 'ls' }]} />);
    expect(document.querySelector('details, summary')).toBeNull();
    expect(screen.getByRole('log', { name: '진행 과정' }).textContent).toContain('Bash ls');
    expect(css).not.toMatch(/details\.log|\.log summary/);
    // Every screen shows a run's progress through the run box, which draws the terminal without a fold.
    expect(runBox).toContain('<Terminal steps={m.steps} logRef={stepsRef} />');
    expect(runBox).not.toMatch(/<details|<summary>진행 과정/);
  });

  it('switches between wrapping and one line with sideways scroll, and remembers the choice per browser', () => {
    const kept = new Map<string, string>();
    const localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } };
    vi.stubGlobal('localStorage', localStorage);
    expect(rule('.term[data-wrap="off"] .steps')).toContain('overflow-x: auto');
    expect(rule('.term[data-wrap="off"] .steps div')).toContain('white-space: pre; overflow-wrap: normal;');
    render(<Terminal steps={[]} />);
    const term = document.querySelector('.term') as HTMLElement;
    const button = screen.getByRole('button', { name: '줄바꿈' });
    expect(term.dataset.wrap).toBe('on');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.title).toMatch(/^줄바꿈 켜짐/);
    fireEvent.click(button);
    expect(term.dataset.wrap).toBe('off');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.title).toMatch(/^줄바꿈 꺼짐/);
    expect(localStorage.getItem(WRAP_KEY)).toBe('off');
    cleanup();
    // A new terminal (another run, a reload) starts with the remembered choice.
    render(<Terminal steps={[]} />);
    expect((document.querySelector('.term') as HTMLElement).dataset.wrap).toBe('off');
    fireEvent.click(screen.getByRole('button', { name: '줄바꿈' }));
    expect(localStorage.getItem(WRAP_KEY)).toBe('on');
  });

  // On an iPhone turning the wrap off made the terminal's text much larger, and turning it on again did not make it
  // smaller: Safari enlarges text in a block wider than the screen on its own. The page turns that off for all of
  // its text (tables, code and results that scroll sideways too); the viewport still lets a pinch zoom in.
  it('keeps its text size when the wrap is switched on a phone: the browser does not enlarge the page text on its own', async () => {
    expect(rule('html')).toBe('html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }');
    // No other rule turns it back on.
    expect(css.match(/text-size-adjust:[^;]*/g)).toEqual(['text-size-adjust: 100%', 'text-size-adjust: 100%']);
    const index = (await import('../../../assets/dougle_gui/static/index.html?raw')).default;
    expect(index).toContain('<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">');
    expect(index).not.toMatch(/user-scalable|maximum-scale/);
  });

  it('still switches when the browser refuses storage, starting from wrapping', () => {
    const refuse = () => { throw new Error('SecurityError'); };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse });
    expect(savedWrap()).toBe(true);
    render(<Terminal steps={[]} />);
    const button = screen.getByRole('button', { name: '줄바꿈' });
    fireEvent.click(button);
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });
});

describe('터미널 크기 조절', () => {
  const memory = () => {
    const kept = new Map<string, string>();
    const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } };
    vi.stubGlobal('localStorage', store);
    return kept;
  };
  // jsdom has no PointerEvent: a mouse event with a pointer id stands in, so the pointer's position reaches the grip.
  class FakePointer extends MouseEvent { pointerId: number; constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; } }
  beforeEach(() => { vi.stubGlobal('PointerEvent', FakePointer); });
  const vars = (el: Element) => [(el as HTMLElement).style.getPropertyValue('--term-w'), (el as HTMLElement).style.getPropertyValue('--term-h')];

  it('keeps a size between 40 columns by 6 lines and the page width (or 85% of the window height)', () => {
    expect(MIN_SIZE).toEqual({ w: 314, h: 117 });
    expect(clampSize({ w: 100, h: 20 }, { w: 900, h: 700 })).toEqual({ w: 314, h: 117 });
    expect(clampSize({ w: 2000, h: 5000 }, { w: 900, h: 700 })).toEqual({ w: 900, h: 700 });
    expect(clampSize({ w: 700.4, h: 300.6 }, { w: 900, h: 700 })).toEqual({ w: 700, h: 301 });
    expect(clampSize({ h: 300 }, { w: 900, h: 700 })).toEqual({ w: undefined, h: 300 });
    // A page narrower than the minimum keeps the minimum (CSS then holds it at 100%).
    expect(clampSize({ w: 500 }, { w: 200, h: 700 }).w).toBe(314);
  });

  it('resizes from its corner by dragging, keeps the size per browser and restores it in a new terminal', () => {
    const kept = memory();
    render(<Terminal steps={[]} />);
    const term = document.querySelector('.term') as HTMLElement;
    expect(vars(term)).toEqual(['', '']);
    const grip = screen.getByRole('button', { name: '터미널 크기 조절' });
    fireEvent.pointerDown(grip, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(grip, { clientX: 200, clientY: 50, pointerId: 1 });
    // While dragging the window follows the pointer; the size is kept only when the pointer is let go.
    expect(vars(term)).toEqual(['990px', '470px']);
    expect(kept.has(SIZE_KEY)).toBe(false);
    fireEvent.pointerUp(grip, { clientX: 260, clientY: 40, pointerId: 1 });
    expect(vars(term)).toEqual(['1050px', '460px']);
    // A height set by hand turns the default shape off.
    expect(term.dataset.sized).toBe('h');
    expect(JSON.parse(kept.get(SIZE_KEY) || '{}')).toEqual({ w: 1050, h: 460 });
    cleanup();
    render(<Terminal steps={[]} />);
    expect(vars(document.querySelector('.term') as Element)).toEqual(['1050px', '460px']);
    expect(savedSize()).toEqual({ w: 1050, h: 460 });
  });

  it('goes back to 120 columns by 30 lines with 기본 크기, and every terminal on the page takes the same size', () => {
    const kept = memory();
    render(<><Terminal steps={[]} /><Terminal steps={[]} /></>);
    const [one, two] = [...document.querySelectorAll('.term')];
    const grip = screen.getAllByRole('button', { name: '터미널 크기 조절' })[0];
    fireEvent.keyDown(grip, { key: 'ArrowDown' });
    fireEvent.keyDown(grip, { key: 'ArrowRight' });
    expect(vars(one)).toEqual(['948px', '537px']);
    expect(vars(two)).toEqual(vars(one));
    const reset = screen.getAllByRole('button', { name: '기본 크기' })[1];
    expect(reset.getAttribute('title')).toContain('120열 × 30줄');
    fireEvent.click(reset);
    expect(vars(one)).toEqual(['', '']);
    expect((one as HTMLElement).dataset.sized).toBeUndefined();
    expect(vars(two)).toEqual(['', '']);
    expect(kept.has(SIZE_KEY)).toBe(false);
  });

  it('changes only the height on a phone', () => {
    memory();
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('640px'), media: q, addEventListener() {}, removeEventListener() {} }));
    render(<Terminal steps={[]} />);
    const grip = screen.getByRole('button', { name: '터미널 크기 조절' });
    fireEvent.pointerDown(grip, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(grip, { clientX: 300, clientY: 160, pointerId: 1 });
    expect(vars(document.querySelector('.term') as Element)).toEqual(['', '580px']);
    expect(css.slice(css.indexOf('@media (max-width: 640px)'))).toContain('  .term { width: 100%; }');
  });

  it('still resizes when the browser refuses storage', () => {
    const refuse = () => { throw new Error('SecurityError'); };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse });
    expect(savedSize()).toEqual({});
    render(<Terminal steps={[]} />);
    fireEvent.keyDown(screen.getByRole('button', { name: '터미널 크기 조절' }), { key: 'ArrowUp' });
    expect(vars(document.querySelector('.term') as Element)).toEqual(['', '503px']);
    fireEvent.click(screen.getByRole('button', { name: '기본 크기' }));
    expect(vars(document.querySelector('.term') as Element)).toEqual(['', '']);
  });
});

describe('복사 버튼', () => {
  it('is an icon named 복사 that turns into a check named 복사됨 for 1.5 seconds, with no words shown, then turns back', async () => {
    vi.useFakeTimers();
    const copy = vi.fn(async () => {});
    const { container } = render(<CopyButton copy={copy} />);
    const button = screen.getByRole('button', { name: '복사' });
    expect(button.getAttribute('title')).toBe('복사');
    const icon = button.innerHTML;
    expect(button.dataset.state).toBe('idle');
    await act(async () => { fireEvent.click(button); });
    expect(copy).toHaveBeenCalledTimes(1);
    expect(button.dataset.state).toBe('done');
    expect([button.getAttribute('aria-label'), button.getAttribute('title')]).toEqual(['복사됨', '복사됨']);
    expect(button.querySelector('svg path')?.getAttribute('d')).toBe('M3 8.5l3.2 3L13 4.5');
    // Only the button: no words beside or inside it.
    expect([container.textContent, container.children.length, screen.queryByRole('status')]).toEqual(['', 1, null]);
    act(() => { vi.advanceTimersByTime(COPY_SHOWN_MS - 100); });
    expect(button.dataset.state).toBe('done');
    act(() => { vi.advanceTimersByTime(200); });
    expect([button.dataset.state, button.getAttribute('aria-label'), button.innerHTML]).toEqual(['idle', '복사', icon]);
    expect(COPY_SHOWN_MS).toBe(1500);
  });

  it('is named 복사 실패 (a cross) when the copy fails', async () => {
    const { container } = render(<CopyButton copy={async () => { throw new Error('denied'); }} />);
    const button = screen.getByRole('button', { name: '복사' });
    await act(async () => { fireEvent.click(button); });
    expect([button.dataset.state, button.getAttribute('aria-label'), container.textContent]).toEqual(['failed', '복사 실패', '']);
  });

  it('is what the Slack send panel uses, next to a tab named 미리보기', async () => {
    stubFetch({
      '/api/slack/destinations': { default: 'd1', destinations: [{ id: 'd1', name: '내 DM', type: 'user', target: 'U1', self: true }] },
      '/api/runs/aaaaaaaaaaaa/slack-compose': { id: 'ffffffffffff', status: 'done', result: '*요약*\n1) 확인\n2) 신청\n\n*✦ dougle*' },
    });
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await act(async () => { render(<SendPanel runId="aaaaaaaaaaaa" sends={() => []} answerText="답변" onClose={() => {}} onFail={() => {}} />); });
    expect((document.querySelector('[data-view=preview]') as HTMLElement).textContent).toBe('미리보기');
    expect(document.body.textContent).not.toMatch(/Slack 미리보기|붙여 넣기용 복사/);
    const button = screen.getByRole('button', { name: '복사' });
    await act(async () => { fireEvent.click(button); });
    expect(writeText).toHaveBeenCalledWith('**요약**\n1. 확인\n2. 신청\n\n**✦ dougle**');
    expect(button.dataset.state).toBe('done');
  });
});

it('keeps the legacy review header out of the Slack body and never limits where it goes', async () => {
  const id = 'aaaaaaaaaaaa';
  stubFetch({
    '/api/slack/destinations': { default: 'c', destinations: [
      { id: 'c', type: 'channel', name: '외부' }, { id: 'me', type: 'user', self: true, name: '내 DM' }] },
    [`/api/runs/${id}/slack-compose`]: { id, status: 'done', review_required: true,
      result: '[확인 필요]\n안녕하세요, 확인한 내용 안내드립니다.\n확인해 주세요.\n\n**✦ dougle**' },
  });
  await act(async () => { render(<SendPanel runId={id} sends={() => []} answerText="답변" onClose={() => {}} onFail={() => {}} />); });
  expect(screen.queryByText(/본인 검토용 문안은/)).toBeNull();
  const input = document.querySelector('textarea')!;
  expect(input.value.startsWith('안녕하세요')).toBe(true);
  fireEvent.change(input, { target: { value: input.value.replace('확인해 주세요.', '다시 확인해 주세요.') } });
  expect(document.querySelector('.slack-lines')?.textContent).not.toContain('[확인 필요]');
  // An answer with open items may go to any picked place, a channel included.
  expect((document.querySelector('[data-send]') as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(document.querySelector('input[value=me]')!);
  expect((document.querySelector('[data-send]') as HTMLButtonElement).disabled).toBe(false);
});
