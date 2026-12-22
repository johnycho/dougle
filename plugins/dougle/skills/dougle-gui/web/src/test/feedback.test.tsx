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

it('runs an impact study without making an ordinary answer into an approval', async () => {
  const calls = stubFetch({ '/api/runs': body => body ? {id:'run'} : [] });
  const ui = render(<PageAsk params={new URLSearchParams()} />);
  fireEvent.click(ui.getByText('변경 영향 분석'));
  fireEvent.change(ui.getByRole('textbox'), {target:{value:'차감 시점을 옮기면?'}});
  fireEvent.click(ui.getByRole('button',{name:'질문하기'}));
  fireEvent.click(await ui.findByText('모의 답변'));
  expect(calls[0].body).toMatchObject({kind:'ask',input:expect.stringContaining('지식이나 원본을 변경하지 마세요')});
  expect(ui.queryByText('함께 수정')).toBeNull();
});
