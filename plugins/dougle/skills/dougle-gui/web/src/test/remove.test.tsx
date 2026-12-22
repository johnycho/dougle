import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Recoveries, RemoveForm } from '../pages/Remove';
import { stubFetch } from './fetchStub';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const bindings = [{ id: 'github.com/org/k::receiving', repository: 'github.com/org/k', project: 'receiving', merged: 'abcdef1234' }];
const sources = [
  { key: 'S001', title: 'S001 — 내 저장소', state: 'read' },
  { key: 'S002', title: 'S002 — 가져온 정책', state: 'read', imported: true, package: 'github.com/org/k::receiving' },
  { key: 'S003', title: 'S003 — 가져온 DB', state: 'partial', imported: true, package: 'github.com/org/k::receiving' },
  { key: 'S004', title: 'S004 — 지운 패키지 소스', state: 'read', imported: true, package: 'github.com/org/gone::x' },
];
const box = (name: string, value: string) => document.querySelector(`input[name=${name}][value="${value}"]`) as HTMLInputElement;

describe('정리하기 selection', () => {
  it('picks and locks the sources of a picked package, and releases them when it is unpicked', () => {
    render(<RemoveForm sources={sources} bindings={bindings} job={null} onStart={() => {}} />);
    expect(screen.getByText('정리할 대상을 아래 목록에서 고르세요.')).toBeTruthy();
    fireEvent.click(box('package', bindings[0].id));
    expect([box('source', 'S002'), box('source', 'S003')].map(b => [b.checked, b.disabled])).toEqual([[true, true], [true, true]]);
    expect(box('source', 'S003').title).toBe('고른 지식 패키지와 함께 삭제합니다.');
    // A source whose package is not listed stays a target of its own.
    expect(box('source', 'S004').disabled).toBe(false);
    expect(screen.getByText('지식 패키지 1개(가져온 소스 2개 함께), 소스 0개 선택')).toBeTruthy();
    fireEvent.click(box('source', 'S001'));
    expect(screen.getByText('지식 패키지 1개(가져온 소스 2개 함께), 소스 1개 선택')).toBeTruthy();
    const all = document.querySelector('input[data-all=source]') as HTMLInputElement;
    expect(all.indeterminate).toBe(true);
    fireEvent.click(box('package', bindings[0].id));
    expect([box('source', 'S002').checked, box('source', 'S002').disabled]).toEqual([false, false]);
    expect(screen.getByText('지식 패키지 0개, 소스 1개 선택')).toBeTruthy();
  });

  it('selects all sources from the header except the locked ones, and sends only free targets', async () => {
    const calls = stubFetch({ '/api/removal': { sources: [], packages: [], topics: 0, claims_only: 0, claims_shared: 0, topics_emptied: 0, imported_sources: 0, topic_list: [] } });
    render(<RemoveForm sources={sources} bindings={bindings} job={null} onStart={() => {}} />);
    fireEvent.click(box('package', bindings[0].id));
    fireEvent.click(document.querySelector('input[data-all=source]') as HTMLInputElement);
    expect((document.querySelector('input[data-all=source]') as HTMLInputElement).checked).toBe(true);
    await act(async () => { fireEvent.click(screen.getByText('삭제')); });
    expect(calls[0].url).toBe(`/api/removal?sources=${encodeURIComponent('S001,S004')}&packages=${encodeURIComponent(bindings[0].id)}`);
    expect(screen.getByText('삭제 확인')).toBeTruthy();
  });
});

it('preselects only the requested source without starting a deletion', () => {
  const calls = stubFetch({});
  render(<RemoveForm sources={sources} bindings={bindings} initial="S002" job={null} onStart={() => {}} />);
  expect(sources.filter(s => box('source', s.key).checked).map(s => s.key)).toEqual(['S002']);
  expect(box('package', bindings[0].id).checked).toBe(false);
  expect(calls).toHaveLength(0);
});

it('confirms a specific local recovery without posting backup bodies or paths', async () => {
  const row = { ref: 'abc', title: '입고 정책', count: 1, at: '2026-12-22T00:00:00Z', kind: 'source' };
  const calls = stubFetch({ '/api/recoveries': body => body ? { id: 'job' } : [row], '/api/runs': [] });
  const onStart = vi.fn();
  const ui = render(<Recoveries onStart={onStart} />);
  fireEvent.click(await ui.findByText(/최근 삭제한 자료/));
  fireEvent.click(ui.getByText('복구'));
  fireEvent.click(ui.getByText('취소'));
  expect(calls.filter(c => c.method === 'POST')).toHaveLength(0);
  fireEvent.click(ui.getByText('복구'));
  await act(async () => { fireEvent.click(ui.getByText('이 PC에 복구')); });
  expect(calls.filter(c => c.method === 'POST').map(c => c.body)).toEqual([{ref: row.ref}]);
  expect(onStart).toHaveBeenCalledWith({id:'job'});
});
