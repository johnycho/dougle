/// <reference types="vite/client" />
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../App.tsx?raw';
import ask from '../pages/Ask.tsx?raw';
import common from '../pages/common.tsx?raw';
import remove from '../pages/Remove.tsx?raw';
import runsPage from '../pages/Runs.tsx?raw';
import runsLib from '../lib/runs.ts?raw';
import chain from '../components/Chain.tsx?raw';
import runBox from '../components/RunBox.tsx?raw';
import terminal from '../components/Terminal.tsx?raw';
import { RunBox } from '../components/RunBox';
import { cardsBelow, contentCenter, PendingCards, pendingLabel } from '../components/PendingCards';
import { stubFetch } from './fetchStub';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.innerHTML = ''; });

// A server-sent event stream the test feeds by hand.
class FakeSource {
  static last: FakeSource | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  constructor() { FakeSource.last = this; }
  addEventListener() {}
  close() {}
  send(event: object) { this.onmessage?.({ data: JSON.stringify(event) }); }
}

it('Codex 승인 카드에서 같은 요청을 계속 허용하고 질문 카드에서 선택지를 보냅니다', async () => {
  const root = '/api/runs/abcdef123456';
  const approval = root + '/approvals/aaaaaaaa';
  const question = root + '/questions/bbbbbbbb';
  vi.stubGlobal('EventSource', FakeSource);
  const calls = stubFetch({
    [root]: { id: 'abcdef123456', kind: 'ask', phase: 'run', title: '질문', status: 'running', created: 1796800000 },
    [approval]: { status: 'allow_always' },
    [question]: { status: 'answered' },
  });
  await act(async () => { render(<RunBox runId="abcdef123456" />); });
  await act(async () => {
    FakeSource.last!.send({ kind: 'approval', id: 'aaaaaaaa', tool: 'Codex Bash', detail: 'echo synthetic' });
    FakeSource.last!.send({ kind: 'question', id: 'bbbbbbbb', question: '선택해 주세요.', choices: ['첫째'] });
  });
  expect(screen.queryByRole('button', { name: '허용' })).not.toBeNull();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '같은 요청은 계속 허용' })); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '첫째' })); });
  expect(calls.filter(c => c.method === 'POST')).toEqual([
    { method: 'POST', url: approval, body: { decision: 'allow_always' } },
    { method: 'POST', url: question, body: { answer: '첫째' } },
  ]);
});

describe('페이지는 스스로 스크롤하지 않음', () => {
  it('has no code that moves the window to follow a run, a review or a new card', () => {
    for (const source of [ask, common, remove, runsPage, runsLib, chain, runBox, terminal]) {
      expect(source).not.toMatch(/scrollIntoView|scrollingElement|followBottom|followRun/);
    }
    for (const source of [ask, common, remove, runsLib, chain, runBox, terminal]) expect(source).not.toMatch(/window\.scrollTo/);
    // The run list's pager (the shared Pager) goes to the top of the list it draws when a page button is pressed,
    // and only then.
    expect(runsPage.match(/window\.scrollTo\(0, 0\)/g)?.length).toBe(1);
    expect(runsPage.split('\n').filter(l => l.includes('window.scrollTo')).every(l => /<Pager [^\n]*onPage=/.test(l))).toBe(true);
    // The terminal keeps to its own bottom: only its log box's scrollTop changes.
    expect(runBox).toContain('stepsRef.current.scrollTop = stepsRef.current.scrollHeight');
  });

  it('keeps the window still while a run writes lines, an answer and an approval card', async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    const intoView = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: intoView });
    vi.stubGlobal('EventSource', FakeSource);
    stubFetch({ '/api/runs/abcdef123456': { id: 'abcdef123456', kind: 'ask', phase: 'run', title: '질문', status: 'running', created: 1796800000 } });
    await act(async () => { render(<RunBox runId="abcdef123456" />); });
    await act(async () => {
      for (let i = 0; i < 30; i++) FakeSource.last!.send({ kind: 'tool', name: 'Bash', detail: `ls ${i}`, at: 1796800000 + i });
      FakeSource.last!.send({ kind: 'text', text: '답변 '.repeat(400), at: 1796800040 });
      FakeSource.last!.send({ kind: 'approval', id: 'a1', tool: 'Bash', detail: 'git log', at: 1796800041 });
    });
    expect(document.querySelectorAll('.steps .line').length).toBe(30);
    expect(document.querySelector('.approval')).toBeTruthy();
    expect(scrollTo).not.toHaveBeenCalled();
    expect(intoView).not.toHaveBeenCalled();
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  it('opens every screen at its top, the browser keeping no old position', () => {
    expect(app).toMatch(/useLayoutEffect\(\(\) => \{\n\s+try \{ history\.scrollRestoration = 'manual'; \} catch \(_\) \{[^}]*\}\n\s+window\.scrollTo\(0, 0\);\n\s+\}, \[visit\]\);/);
    // `visit` counts every address change, including the first draw.
    expect(app).toContain("const onHash = () => { setHash(location.hash); setVisit(v => v + 1); };");
  });
});

describe('화면 밖 승인·질문 카드 버튼', () => {
  const card = (cls: string, top: number) => {
    const el = document.createElement('div');
    el.className = cls;
    el.getBoundingClientRect = () => ({ top, bottom: top + 100 }) as DOMRect;
    document.body.appendChild(el);
    return el;
  };
  beforeEach(() => { vi.stubGlobal('innerHeight', 800); });
  const settle = () => act(async () => { await new Promise(r => setTimeout(r, 40)); });

  it('counts the cards waiting below the window, approvals first', () => {
    const a = card('approval', 900), q = card('approval question', 1200);
    card('approval', 300);
    expect(cardsBelow(document, 800)).toEqual([a, q]);
    expect(pendingLabel([a, q])).toBe('승인 대기 1건 ↓');
    expect(pendingLabel([q])).toBe('질문 1건 ↓');
  });

  it('shows a button for cards below, brings the first into view and focuses it, and goes away once none is below', async () => {
    const first = card('approval', 1500);
    card('approval', 1900);
    render(<PendingCards />);
    await settle();
    const button = screen.getByRole('button', { name: '승인 대기 2건 ↓' });
    const intoView = vi.fn();
    first.scrollIntoView = intoView;
    fireEvent.click(button);
    expect(intoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'center' }));
    expect(document.activeElement).toBe(first);
    expect(first.getAttribute('tabindex')).toBe('-1');
    // The reader reached the cards: nothing waits below any more.
    first.getBoundingClientRect = () => ({ top: 300, bottom: 400 }) as DOMRect;
    document.querySelectorAll('.approval')[1].getBoundingClientRect = () => ({ top: 500, bottom: 600 }) as DOMRect;
    fireEvent.scroll(window);
    await settle();
    expect(screen.queryByRole('button', { name: /건 ↓/ })).toBeNull();
  });

  it('says 질문 for questions only and disappears when the cards are answered', async () => {
    const q = card('approval question', 1200);
    render(<PendingCards />);
    await settle();
    expect(screen.getByRole('button', { name: '질문 1건 ↓' })).toBeTruthy();
    q.remove();
    await settle();
    expect(screen.queryByRole('button', { name: /건 ↓/ })).toBeNull();
  });

  it('stands in the middle of the content column, not of the window', async () => {
    const view = document.createElement('main');
    view.id = 'view';
    view.getBoundingClientRect = () => ({ left: 240, width: 800, top: 0, bottom: 800 }) as DOMRect;
    document.body.appendChild(view);
    card('approval', 1200);
    render(<PendingCards />);
    await settle();
    expect(contentCenter()).toBe(640);
    expect((screen.getByRole('button', { name: '승인 대기 1건 ↓' }) as HTMLElement).style.left).toBe('640px');
    // Without a content column (or on a phone, where it is the whole width) the window's middle.
    view.remove();
    vi.stubGlobal('innerWidth', 390);
    expect(contentCenter()).toBe(195);
  });

  it('stays fixed at the bottom centre above the safe area', async () => {
    const css = (await import('../app.css?raw')).default;
    expect(css).toMatch(/\.pending-cards \{ position: fixed;[^}]*left: 50%; bottom: calc\(16px \+ env\(safe-area-inset-bottom\)\); transform: translateX\(-50%\);/);
  });
});
