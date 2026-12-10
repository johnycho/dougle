import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListTable } from '../components/ui';
import { PageSources } from '../pages/Knowledge';
import { stubFetch } from './fetchStub';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('소스 관찰 칸', () => {
  it("links a GitHub source's commits and leaves deploy tags and other sources' words alone", async () => {
    stubFetch({ '/api/sources': [
      { key: 'S001', title: 'S001 — rms-server', state: 'partial', location: 'https://github.com/org/rms-server',
        observed: '2026-11-04 (reload 2026-11-06: fe3c2ae, 이미지 태그 20261105-02)' },
      { key: 'S002', title: 'S002 — 정책', state: 'read', location: 'https://wiki.example/x', observed: '2026-11-07 (reload. 이전 2026-11-06 abc1234)' },
      { key: 'S003', title: 'S003 — Kafka UI', state: 'partial', observed: '2026-11-09' },
    ] });
    render(<PageSources />);
    const link = (await screen.findByText('fe3c2ae')).closest('a');
    expect(link?.getAttribute('href')).toBe('https://github.com/org/rms-server/commit/fe3c2ae');
    expect(document.querySelectorAll('td.observed a')).toHaveLength(1);
    expect(screen.getByText(/20261105-02/)).toBeTruthy();
    // A note of one line is a timeline of one dot as well.
    expect([...document.querySelectorAll('td.observed ul.obs')].map(ul => ul.children.length)).toEqual([2, 2, 1]);
  });
});

describe('목록 표의 모바일 카드', () => {
  it("names every cell after its column and marks the card's first line and select box", () => {
    const table = (rows: string[]) => (
      <ListTable><thead><tr><th className="num">#</th><th data-label="" data-card="check"><input type="checkbox" /></th><th>ID</th><th data-card="main">대상</th><th>상태</th></tr></thead>
        <tbody>{rows.map((r, i) => <tr key={r}><td className="num">{i + 1}</td><td><input type="checkbox" /></td><td>{r}</td><td>{`대상 ${r}`}</td><td>읽음</td></tr>)}</tbody></ListTable>
    );
    const { rerender } = render(table(['S001']));
    const cells = () => [...document.querySelectorAll('tbody tr:last-child td')] as HTMLElement[];
    expect(cells().map(c => c.dataset.label)).toEqual(['#', '', 'ID', '대상', '상태']);
    expect(cells().map(c => c.dataset.card ?? null)).toEqual([null, 'check', null, 'main', null]);
    // Rows added later are named as well.
    rerender(table(['S001', 'S002']));
    expect(cells()[3].dataset.card).toBe('main');
    expect(cells()[2].dataset.label).toBe('ID');
  });

  it('leaves a table without a header row alone', () => {
    render(<ListTable className="pkg-info"><tbody><tr><th>저장소</th><td>org/repo</td></tr></tbody></ListTable>);
    expect((document.querySelector('td') as HTMLElement).dataset.label).toBeUndefined();
  });
});
