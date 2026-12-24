import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PageAsk, thread } from '../pages/Ask';
import { stubFetch } from './fetchStub';

vi.mock('../components/RunBox', () => ({
  RunBox: ({onFinish}: {onFinish: (run: object) => void}) => <button onClick={() =>
    onFinish({session: 's1', result: '정정 제안 · 함께 수정 · 이번 답변만', status:'done'})}>모의 답변</button>,
}));
afterEach(() => { cleanup(); thread.items = []; thread.session = null; vi.unstubAllGlobals(); });

it.each(['함께 수정','이번 답변만'])('waits for an explicit correction decision (%s) in the same session', async decision => {
  let id = 0;
  thread.session = 's1';
  const calls = stubFetch({ '/api/runs': body => body ? {id: String(++id)} : [] });
  const ui = render(<PageAsk params={new URLSearchParams()} />);
  fireEvent.click(ui.getByText('답변 정정'));
  fireEvent.change(ui.getByRole('textbox'), {target:{value:'결제 완료 때 차감합니다.'}});
  fireEvent.click(ui.getByRole('button',{name:'질문하기'}));
  fireEvent.click(await ui.findByText('모의 답변'));
  expect(id).toBe(1);
  expect(calls[0].body).toMatchObject({kind:'ask', session:'s1', input:expect.stringContaining('저장 전에')});
  fireEvent.click(ui.getByText(decision));
  await waitFor(() => expect(id).toBe(2));
  const post = calls.filter(c => c.method === 'POST')[1];
  expect(post.body).toMatchObject({kind:'ask',session:'s1',input:expect.stringContaining(decision)});
  expect(ui.queryByText('확인한 정정안을 개인 지식에 반영할까요?')).toBeNull();
});

it('sends a natural-language impact question unchanged and offers only correction after the answer', async () => {
  const calls = stubFetch({ '/api/runs': body => body ? {id:'run'} : [] });
  const ui = render(<PageAsk params={new URLSearchParams()} />);
  expect(ui.container.querySelector('.ask-modes')).toBeNull();
  expect(ui.queryByRole('button', {name:'변경 영향 분석'})).toBeNull();
  const input = '재고 차감을 결제 완료 시점으로 옮기면 어디에 영향이 있나요?';
  fireEvent.change(ui.getByRole('textbox'), {target:{value:input}});
  fireEvent.click(ui.getByRole('button',{name:'질문하기'}));
  fireEvent.click(await ui.findByText('모의 답변'));
  expect(calls[0].body).toMatchObject({kind:'ask', input});
  expect(ui.queryByRole('button', {name:'변경 영향 분석'})).toBeNull();
  expect(ui.getByRole('button', {name:'답변 정정'})).toBeTruthy();
  expect(ui.queryByText('함께 수정')).toBeNull();
});

it('queues repeated explicit self DMs during a run, without resuming the previous session', async () => {
  let id = 0;
  thread.session = 'previous';
  const calls = stubFetch({ '/api/runs': body => body ? {id: String(++id)} : [] });
  const ui = render(<PageAsk params={new URLSearchParams()} />);
  const input = ui.getByRole('textbox');
  const button = ui.getByRole('button', {name:'질문하기'}) as HTMLButtonElement;
  const ask = '아래 Slack 문의 글에 답할 내용을 조사한 뒤, 원문 글 작성자에게 Slack에서 답할 답변을 만들어 Slack DM으로 나에게 보내 주세요.\n- 원문: https://test.slack.com/archives/C1234567/p1700000000000001 (channel_id C1234567, ts 1700000000.000001).';
  for (const text of [ask, ask, ask.replace('\n',' ')]) {
    fireEvent.change(input, {target:{value:text}});
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    fireEvent.change(input, {target:{value:'일반 질문'}});
    expect(button.disabled).toBe(true);
  }
  await waitFor(() => expect(ui.getAllByText('모의 답변')).toHaveLength(3));
  const posts = calls.filter(c => c.method === 'POST');
  expect(posts).toHaveLength(3);
  for (const post of posts) expect(post.body).not.toHaveProperty('session');
});
