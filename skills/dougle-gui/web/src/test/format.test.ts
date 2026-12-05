import { describe, expect, it } from 'vitest';
import { observedLines } from '../lib/format';

describe('observedLines', () => {
  it('puts the observation date first and each later date of the note at the start of its own line', () => {
    expect(observedLines('2026-11-04 (reload 2026-11-05 d3cb375, 2026-11-06 53f06e8, 2026-11-07 5496760)')).toEqual(
      ['2026-11-04', '2026-11-05 reload d3cb375', '2026-11-06 53f06e8', '2026-11-07 5496760']);
    expect(observedLines('2026-11-04 (reload 2026-11-05: 원격 헤드 동일 확인, 2026-11-06 동일)')).toEqual(
      ['2026-11-04', '2026-11-05 reload: 원격 헤드 동일 확인', '2026-11-06 동일']);
  });

  it('also starts a line at a semicolon or full stop shortly before a date, and after the closing bracket', () => {
    expect(observedLines('2026-11-04 (reload 2026-11-06: 230ed81, Dockerfile 3개만 변경; reload 2026-11-07: 444364b, 입고이슈 등록 REST 전환)'))
      .toEqual(['2026-11-04', '2026-11-06 reload: 230ed81, Dockerfile 3개만 변경', '2026-11-07 reload: 444364b, 입고이슈 등록 REST 전환']);
    expect(observedLines('2026-11-09 (connect. 이전 2026-11-07)')).toEqual(['2026-11-09 connect', '2026-11-07 이전']);
    expect(observedLines('2026-11-05 (reload. 1115b1c 는 2026-11-04 관측, 2026-11-06 동일)'))
      .toEqual(['2026-11-05 reload', '2026-11-04 관측: 1115b1c', '2026-11-06 동일']);
    expect(observedLines('2026-11-04 (reload 2026-11-06: fe3c2ae, 설정·배포 파일만 변경). 2026-11-15 refresh 완료(2c18899, KST 기준 날짜)'))
      .toEqual(['2026-11-04', '2026-11-06 reload: fe3c2ae, 설정·배포 파일만 변경', '2026-11-15 refresh 완료(2c18899, KST 기준 날짜)']);
    expect(observedLines('2026-11-17T12:18Z (초안 검증 첫 읽기 2026-11-17T11:40Z)')).toEqual(['2026-11-17T12:18Z', '2026-11-17T11:40Z 초안 검증 첫 읽기']);
  });

  it('joins a note without a full date to the line before it', () => {
    expect(observedLines('2026-11-07 (reload. 새 글 없음, 11-07 03:58 KST 까지)')).toEqual(['2026-11-07 reload. 새 글 없음, 11-07 03:58 KST 까지']);
    expect(observedLines('2026-11-05 (lps 20261105-02, RMS 20261105-01_stg)')).toEqual(['2026-11-05 lps 20261105-02, RMS 20261105-01_stg']);
  });

  it('leaves a note without brackets as it is', () => {
    expect(observedLines('2026-11-30 09:00 KST, commit 1a2b3c4')).toEqual(['2026-11-30 09:00 KST, commit 1a2b3c4']);
    expect(observedLines('-')).toEqual(['-']);
    expect(observedLines('')).toEqual([]);
  });
});
