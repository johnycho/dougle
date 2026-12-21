import { cleanup, fireEvent, render, screen, act } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Investigation, acceptView, type AskView } from '../components/Investigation';
import { SendPanel } from '../components/SlackSend';
import { stubFetch } from './fetchStub';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const data = { title: '지연', summary: '경로를 확인했습니다.', time: '15:00', unit: 'ms', view: 'flow', items: [
  { id: 'a', name: '경로 A', evidence: '자료 A', status: 'ok', value: 15 },
  { id: 'b', name: '경로 B', evidence: '<img src=x>', status: 'alert', sourceUrl: 'https://team.slack.com/archives/C12345/p1234567890123456', value: 25, from: ['a'] },
] };

it('only opens on request, keeps selection on new evidence, and never runs source content', () => {
  const view: AskView = {};
  acceptView(view, data);
  const ui = render(<Investigation view={view} />);
  const open = screen.getByRole('button');
  const host = open.nextElementSibling!;
  expect(host.shadowRoot).toBeNull();
  fireEvent.click(open);
  const root = host.shadowRoot!;
  expect(root.querySelector('aside p')?.textContent).toBe('<img src=x>');
  expect(root.querySelector('img')).toBeNull();
  const link = root.querySelector<HTMLAnchorElement>('aside a')!;
  expect(link.href).toBe(data.items[1].sourceUrl);
  expect(link.target).toBe('_blank');
  expect(link.rel).toBe('noopener noreferrer');
  expect(root.querySelector('footer, aside button, textarea, canvas')).toBeNull();
  fireEvent.click(root.querySelector('[data-id="a"]')!);
  expect(root.querySelector('aside a')).toBeNull();
  acceptView(view, { ...data, view: 'timeline', summary: '갱신' });
  acceptView(view, { view: 'bad' });
  ui.rerender(<Investigation view={view} />);
  expect(root.querySelector('aside h3')?.textContent).toBe('경로 A');
  expect(root.querySelector('.summary')?.textContent).toBe('갱신');
  fireEvent.click(root.querySelector('[data-id="b"]')!);
  expect(root.querySelector('aside a')?.textContent).toBe('Slack 원문 보기 ↗');
  acceptView(view, { ...data, items: data.items.map(item => ({ ...item, sourceUrl: undefined })) });
  ui.rerender(<Investigation view={view} />);
  expect(root.querySelector('aside a')).toBeNull();
  fireEvent.click(open);
  expect((host as HTMLDivElement).hidden).toBe(true);
});

it('renders separate facts as text bullets, keeping single statements and untrusted markup literal', () => {
  const view: AskView = {};
  acceptView(view, { ...data, summary: ['버전 2.4', '침해 여부는 미확인'],
    items: [{ ...data.items[0], evidence: ['근거 [1]', '<img src=x>'], rate: 300 }] });
  render(<Investigation view={view} />);
  const open = screen.getByRole('button');
  fireEvent.click(open);
  const root = open.nextElementSibling!.shadowRoot!;
  expect(root.querySelectorAll('.summary li')).toHaveLength(2);
  expect(Array.from(root.querySelectorAll('aside li'), li => li.textContent))
    .toEqual(['초당 요청 300건', '근거 [1]', '<img src=x>']);
  expect(root.querySelector('img')).toBeNull();
});

it('requires a fresh image approval when a signed message changes', async () => {
  const ctx = { fillText: vi.fn(), fillRect: vi.fn() };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,ABC');
  stubFetch({ '/api/slack/destinations': { image_upload: true, default: 'a',
    destinations: [{ id: 'a', name: '문의', type: 'channel', target: 'C1234567' }] },
    '/api/runs/abc/slack-compose': { status: 'done', result: '답변' } });
  await act(async () => { render(<SendPanel snapshot={data} runId="abc" sends={() => []}
    answerText="답변" onClose={() => {}} onFail={() => {}} />); });
  fireEvent.click(screen.getByLabelText(/조사 요약 이미지 첨부/));
  expect(JSON.stringify(ctx.fillText.mock.calls)).not.toMatch(/경로 A|slack\.com/);
  fireEvent.click(document.querySelector('input[name=ack]')!);
  const send = document.querySelector<HTMLButtonElement>('[data-send]')!;
  expect(send.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/이미지를 함께 보내도록/));
  expect(send.disabled).toBe(false);
  fireEvent.change(document.querySelector('textarea[name=text]')!, { target: { value: '수정\n**✦ dougle**' } });
  expect(send.disabled).toBe(true);
});
