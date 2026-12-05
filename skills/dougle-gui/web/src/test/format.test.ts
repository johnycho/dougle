import { describe, expect, it } from 'vitest';
import { observedLines } from '../lib/format';

describe('observedLines', () => {
  it('puts the observation date first and each later date of the note on its own line', () => {
    expect(observedLines('2026-11-04 (reload 2026-11-05 d3cb375, 2026-11-06 53f06e8, 2026-11-07 5496760)')).toEqual(
      ['2026-11-04', 'reload 2026-11-05 d3cb375', '2026-11-06 53f06e8', '2026-11-07 5496760']);
    expect(observedLines('2026-11-04 (reload 2026-11-05: 원격 헤드 동일 확인, 2026-11-06 동일)')).toEqual(
      ['2026-11-04', 'reload 2026-11-05: 원격 헤드 동일 확인', '2026-11-06 동일']);
  });

  it('keeps a note without a later full date on one line', () => {
    expect(observedLines('2026-11-07 (reload. 새 글 없음, 11-07 03:58 KST 까지)')).toEqual(['2026-11-07', 'reload. 새 글 없음, 11-07 03:58 KST 까지']);
    expect(observedLines('2026-11-09 (connect. 이전 2026-11-07)')).toEqual(['2026-11-09', 'connect. 이전 2026-11-07']);
  });

  it('leaves a note without brackets as it is', () => {
    expect(observedLines('2026-11-30 09:00 KST, commit 1a2b3c4')).toEqual(['2026-11-30 09:00 KST, commit 1a2b3c4']);
    expect(observedLines('-')).toEqual(['-']);
    expect(observedLines('')).toEqual([]);
  });
});
