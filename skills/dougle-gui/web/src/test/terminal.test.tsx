/// <reference types="vite/client" />
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import css from '../app.css?raw';
import { SendPanel } from '../components/SlackSend';
import { Terminal, type Step } from '../components/Terminal';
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
    expect(document.querySelectorAll('.term > .term-bar i').length).toBe(3);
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

  it('stays a dark terminal in both themes, wraps long lines and never scrolls sideways', () => {
    expect(rule('.steps')).toMatch(/color: #e6edf3; background: #0d1117;.*overflow-y: auto; overflow-x: hidden;.*font-family: ui-monospace/);
    expect(rule('.term')).toContain('background: #0d1117');
    expect(rule('.steps div')).toContain('white-space: pre-wrap; overflow-wrap: anywhere');
    // The terminal's colours are fixed values, not theme variables, so a light page keeps it dark.
    for (const sel of ['.steps', '.steps .ts', '.steps .tool .tag', '.steps .err, .steps .err .tag', '.steps .skip', '.steps .ok .tag, .steps .done .tag']) {
      expect(rule(sel)).not.toContain('var(--');
    }
    expect(rule('.steps .err, .steps .err .tag')).toContain('#ff7b72');
  });
});

describe('복사 버튼', () => {
  it('is an icon named 복사 that shows 복사됨 for a moment after copying, then turns back', async () => {
    vi.useFakeTimers();
    const copy = vi.fn(async () => {});
    render(<CopyButton copy={copy} />);
    const button = screen.getByRole('button', { name: '복사' });
    expect(button.getAttribute('title')).toBe('복사');
    expect(button.querySelector('svg')).toBeTruthy();
    expect(button.dataset.state).toBe('idle');
    await act(async () => { fireEvent.click(button); });
    expect(copy).toHaveBeenCalledTimes(1);
    expect(button.dataset.state).toBe('done');
    expect(screen.getByRole('status').textContent).toBe('복사됨');
    act(() => { vi.advanceTimersByTime(COPY_SHOWN_MS - 100); });
    expect(button.dataset.state).toBe('done');
    act(() => { vi.advanceTimersByTime(200); });
    expect(button.dataset.state).toBe('idle');
    expect(screen.getByRole('status').textContent).toBe('');
    expect(COPY_SHOWN_MS).toBeGreaterThanOrEqual(1500);
    expect(COPY_SHOWN_MS).toBeLessThanOrEqual(2000);
  });

  it('says 복사 실패 when the copy fails', async () => {
    render(<CopyButton copy={async () => { throw new Error('denied'); }} />);
    const button = screen.getByRole('button', { name: '복사' });
    await act(async () => { fireEvent.click(button); });
    expect(button.dataset.state).toBe('failed');
    expect(screen.getByRole('status').textContent).toBe('복사 실패');
  });

  it('is what the Slack send panel uses, next to a tab named 미리보기', async () => {
    stubFetch({
      '/api/slack/destinations': { default: 'd1', destinations: [{ id: 'd1', name: '내 DM', type: 'user', target: 'U1', self: true }] },
      '/api/runs/aaaaaaaaaaaa/slack-compose': { id: 'ffffffffffff', status: 'done', result: '*요약*\n\n*✦ dougle*' },
    });
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await act(async () => { render(<SendPanel runId="aaaaaaaaaaaa" sends={() => []} answerText="답변" onClose={() => {}} onFail={() => {}} />); });
    expect((document.querySelector('[data-view=preview]') as HTMLElement).textContent).toBe('미리보기');
    expect(document.body.textContent).not.toMatch(/Slack 미리보기|붙여 넣기용 복사/);
    const button = screen.getByRole('button', { name: '복사' });
    await act(async () => { fireEvent.click(button); });
    expect(writeText).toHaveBeenCalledWith('**요약**\n\n**✦ dougle**');
    expect(button.dataset.state).toBe('done');
  });
});
