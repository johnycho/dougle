import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
