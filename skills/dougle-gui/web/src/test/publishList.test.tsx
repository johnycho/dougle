/// <reference types="vite/client" />
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import css from '../app.css?raw';
import { PlanPicker, type Plan } from '../components/Chain';
import { PagePublish } from '../pages/Publish';
import { stubFetch } from './fetchStub';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const block = (media: string) => {
  const start = css.indexOf(`@media (${media}) {`);
  return start < 0 ? '' : css.slice(start, css.indexOf('\n}\n', start));
};
const rule = (text: string, selector: string) => text.split('\n').map(line => line.trim()).find(line => line.startsWith(`${selector} {`)) ?? '';

const PLAN: Plan = {
  repository: 'org/knowledge', branch: 'main', package: 'knowledge/receiving/', remote_commit: '483af0188f3f0a13',
  add: [
    { id: 'customer-return/C-PARTY-PRESCAN', kind: 'claim', change: 'new', statement: '반품검수 흐름에서 상품코드 스캔 전 화면에는 판매구분이 표시되지 않는다' },
    { id: 'ims/C08', kind: 'claim', change: 'changed', statement: '일반 적치의 다른 피킹지번 재고 없음 검사 조건 추가' },
    { id: 'S038', kind: 'source', change: 'changed', statement: '출처의 관련 토픽 추가' },
  ],
  remove: [], kept: [], remote_new: 0,
};

describe('공유할 지식 목록 (원격과 비교한 결과)', () => {
  it('keeps every row its own height in the scrolling list, so wrapped words never run over the next rows', () => {
    // Shrunk to fit the 320px box, a wrapped row was one line (38px on a phone) high and its words ran over the rows below.
    expect(rule(css, '.picks > *')).toBe('.picks > * { flex: none; }');
    expect(rule(css, '.picks')).toContain('overflow-y: auto;');
    expect(rule(css, '.picks > .pick')).toContain('overflow-wrap: anywhere;');
  });

  it('lays a row out as box, id and sentence, change; the box on the first line and the words wrapping in the middle', () => {
    render(<PlanPicker plan={PLAN} confirm={vi.fn()} />);
    const rows = [...document.querySelectorAll('.plan-list > .plan-item')];
    expect(rows).toHaveLength(3);
    expect([...rows[0].children].map(el => el.tagName.toLowerCase() + (el.className ? '.' + el.className.split(' ').join('.') : ''))).toEqual(['input', 'span.plan-text', 'span.hint.plan-note']);
    expect(rows[0].querySelector('.plan-id code')?.textContent).toBe('customer-return/C-PARTY-PRESCAN');
    expect(rows[0].querySelector('.plan-note')?.textContent).toBe('새 항목');
    // The same change before the sentence, for the phone layout.
    expect(rows[1].querySelector('.msg')?.textContent).toBe('바뀜일반 적치의 다른 피킹지번 재고 없음 검사 조건 추가');
    expect(rows[1].querySelector('.msg .plan-note-inline')?.textContent).toBe('바뀜');
    // A source's chip stays with its id.
    expect(rows[2].querySelector('.plan-id .chip')?.textContent).toBe('소스');
    expect(rule(css, '.pick-row')).toContain('display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: start;');
    expect(rule(css, '.plan-item .msg')).toContain('min-width: 0;');
    expect(rule(css, '.plan-note-inline')).toContain('display: none;');
  });

  it('on a phone gives the id the whole first line and writes the change before the sentence instead of on the right', () => {
    const phone = block('max-width: 640px');
    expect(rule(phone, '.plan-item')).toBe('.plan-item { grid-template-columns: auto minmax(0, 1fr); }');
    expect(rule(phone, '.plan-item > .plan-note')).toBe('.plan-item > .plan-note { display: none; }');
    expect(rule(phone, '.plan-note-inline')).toBe('.plan-note-inline { display: inline; }');
    expect(rule(phone, '.plan-text')).toBe('.plan-text { display: block; }');
    // The 18px box on the 24px first line.
    expect(rule(phone, '.pick-row > input[type=checkbox]')).toBe('.pick-row > input[type=checkbox] { margin-top: 3px; }');
  });

  it('still picks one by one and all at once', () => {
    render(<PlanPicker plan={PLAN} confirm={vi.fn()} />);
    const box = document.querySelector('.plan-item input[value="ims/C08"]') as HTMLInputElement;
    fireEvent.click(box);
    expect(document.querySelector('[data-count="add"]')?.textContent).toBe('2/3');
    expect(document.querySelector('[data-picked]')?.textContent).toBe('올림 2개 · 삭제 0개 선택');
    fireEvent.click(document.querySelector('[data-all="add"]') as HTMLInputElement);
    expect(document.querySelector('[data-count="add"]')?.textContent).toBe('3/3');
  });
});

describe('공유하기의 토픽 고르기', () => {
  it('draws each topic as a pick row: box, the title wrapping, its claim count on the right', async () => {
    stubFetch({
      '/api/overview': { bindings: [] },
      '/api/topics': [
        { title: 'purchase-order-capa-cancelled-reservation-soft-delete-warning', claims: 22 },
        { title: '가져온 토픽', claims: 3, imported: true },
      ],
    });
    render(<PagePublish />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const rows = [...document.querySelectorAll('#publish .picks > .pick-row')];
    expect(rows).toHaveLength(1);
    expect([...rows[0].children].map(el => el.tagName.toLowerCase() + (el.className ? '.' + el.className : ''))).toEqual(['input', 'span.pick-title', 'span.chip']);
    expect(rows[0].querySelector('.pick-title')?.textContent).toBe('purchase-order-capa-cancelled-reservation-soft-delete-warning');
    expect(rows[0].querySelector('.chip')?.textContent).toBe('claim 22');
    expect(rule(css, '.pick-row > .chip')).toBe('.pick-row > .chip { line-height: 20px; }');
  });
});
