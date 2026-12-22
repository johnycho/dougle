import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamUpdates } from '../components/TeamUpdates';
import { stubFetch } from './fetchStub';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); location.hash = ''; });
const row = { ref: 'r', latest: 'abc1234', project: 'receiving', branch: 'main', repository: 'github.com/demo/kb' };

it('shows changes on demand without launching any run and snoozes only that revision', async () => {
  const calls = stubFetch({
    '/api/team-updates': [row, {...row, project: 'other', ref: 'r2'}],
    '/api/team-updates/r/abc1234': { added: 1, changed: 2, removed: 3, conflicts: 1 },
  });
  const ui = render(<TeamUpdates />);
  await ui.findByText('receiving 팀 지식이 바뀌었습니다.');
  expect(calls).toHaveLength(1);
  fireEvent.click(ui.getAllByText('변경 내용 보기')[0]);
  await ui.findByText('삭제 3건');
  expect(ui.getByRole('status').textContent).toContain('미해결 충돌 1건');
  fireEvent.click(ui.getAllByText('나중에')[0]);
  expect(ui.queryByText('receiving 팀 지식이 바뀌었습니다.')).toBeNull();
  expect(ui.getByText('other 팀 지식이 바뀌었습니다.')).toBeTruthy();
  expect(calls.every(c => c.method === 'GET')).toBe(true);
});

it('starts only the requested package and branch when clicked', async () => {
  const calls = stubFetch({'/api/team-updates': [row], '/api/runs': body => body ? { id: '123' } : []});
  const ui = render(<TeamUpdates />);
  fireEvent.click(await ui.findByText('가져오기'));
  await waitFor(() => expect(location.hash).toBe('#/run/123'));
  const writes = calls.filter(c => c.method === 'POST');
  expect(writes).toHaveLength(1);
  expect(writes[0].body).toMatchObject({kind: 'fetch', input: expect.stringContaining('main 브랜치에서 knowledge/receiving/')});
});
