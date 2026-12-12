/// <reference types="vite/client" />
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import css from '../app.css?raw';
import { PlanPicker, type FixHooks, type Plan, type Proposal } from '../components/PlanPicker';
import { diffWords } from '../lib/diff';
import { PagePublish } from '../pages/Publish';
import { stubFetch } from './fetchStub';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const block = (media: string) => {
  const start = css.indexOf(`@media (${media}) {`);
  return start < 0 ? '' : css.slice(start, css.indexOf('\n}\n', start));
};
const rule = (text: string, selector: string) => text.split('\n').map(line => line.trim()).find(line => line.startsWith(`${selector} {`)) ?? '';

const PLAN: Plan = {
  repository: 'org/knowledge', branch: 'main', package: 'knowledge/receiving/', remote_commit: '483af0188f3f0a13',
  add: [
    { id: 'customer-return/C-PARTY-PRESCAN', kind: 'claim', change: 'new', statement: '반품검수 흐름에서 상품코드 스캔 전 화면에는 판매구분이 표시되지 않는다', hold: '' },
    { id: 'customer-return/C-PARTY-HIST2', kind: 'claim', change: 'new', statement: '변경 전 반품 화면은 IMS 판매구분 API 를 따로 불러 표시했다', hold: '직원 이름 포함, 수정 필요' },
    { id: 'ims/C05', kind: 'claim', change: 'changed', statement: 'IMS api 모듈 인증 적용 범위 추가', hold: '보안 세부(인증 검사 범위)' },
    { id: 'S038', kind: 'source', change: 'changed', statement: '출처의 관련 토픽 추가', hold: '' },
  ],
  remove: [], kept: [], remote_new: 0,
};
const EDIT: Proposal = {
  id: 'customer-return/C-PARTY-HIST2', run: 'f1f1f1f1f1f1', action: 'edit', path: 'knowledge/customer-return.md',
  original: 'Evidence: IBS-1234 (보고 홍길동, 담당 김철수)', proposed: 'Evidence: IBS-1234 (보고·담당: 입고 담당자)',
  summary: '직원 이름을 역할로 바꿈', reason: '직원 이름 포함',
};
const EXCLUDE: Proposal = {
  id: 'ims/C05', run: 'f1f1f1f1f1f1', action: 'exclude', original: '인증 검사 범위 세부', proposed: '', reason: '보안 세부를 빼면 남는 내용이 없음',
};

function hooks(over: Partial<FixHooks> = {}): FixHooks {
  return { proposals: {}, errors: [], busy: false, request: vi.fn(), apply: vi.fn(), ...over };
}
const row = (id: string) => document.querySelector(`tr[data-id="${id}"]`) as HTMLTableRowElement;
const box = (id: string) => row(id).querySelector('input[type=checkbox]') as HTMLInputElement;
const count = () => document.querySelector('[data-count="add"]')?.textContent;

describe('원격과 비교한 결과 표', () => {
  it('shows each item as a row: box, id, sentence, change, state; a held reason is a badge, not part of the sentence', () => {
    render(<PlanPicker plan={PLAN} confirm={vi.fn()} />);
    const heads = [...document.querySelectorAll('.plan-table thead th')].map(th => th.textContent);
    expect(heads.slice(1)).toEqual(['지식 ID', '내용', '변경', '상태']);
    expect(document.querySelectorAll('.plan-table tbody tr[data-id]')).toHaveLength(4);
    const held = row('customer-return/C-PARTY-HIST2');
    expect(held.className).toBe('held');
    expect([...held.cells].map(td => td.textContent)).toEqual([
      '', 'customer-return/C-PARTY-HIST2', '변경 전 반품 화면은 IMS 판매구분 API 를 따로 불러 표시했다', '새 항목', '보류 · 직원 이름 포함, 수정 필요고치기']);
    expect(row('ims/C05').cells[3].textContent).toBe('바뀜');
    expect(row('S038').querySelector('.plan-id .chip')?.textContent).toBe('소스');
    expect(row('S038').querySelector('[data-state="ok"]')?.textContent).toBe('문제 없음');
    expect(document.querySelector('[data-held="add"]')?.textContent).toBe('보류 2');
  });

  it('keeps the header row in view while the table scrolls in its own box', () => {
    expect(rule(css, '.plan-scroll')).toContain('overflow: auto;');
    expect(rule(css, '.plan-scroll')).toContain('max-height:');
    expect(rule(css, '.plan-scroll > table.list > thead th')).toContain('position: sticky; top: 0;');
  });

  it('starts with held items unpicked, asks once before picking one, and leaves them out of select-all', () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<PlanPicker plan={PLAN} confirm={vi.fn()} />);
    expect(box('customer-return/C-PARTY-HIST2').checked).toBe(false);
    expect(box('ims/C05').checked).toBe(false);
    expect(box('S038').checked).toBe(true);
    expect(count()).toBe('2/4');
    fireEvent.click(box('ims/C05'));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0]).toContain('보안 세부(인증 검사 범위)');
    expect(box('ims/C05').checked).toBe(false);
    fireEvent.click(box('ims/C05'));
    expect(box('ims/C05').checked).toBe(true);
    expect(count()).toBe('3/4');
    // Clearing and selecting all again picks only the items that are not held.
    const all = document.querySelector('[data-all="add"]') as HTMLInputElement;
    fireEvent.click(all);
    expect(count()).toBe('0/4');
    fireEvent.click(all);
    expect(count()).toBe('2/4');
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('asks for a proposal for one held item or for all of them', () => {
    const fix = hooks();
    render(<PlanPicker plan={PLAN} confirm={vi.fn()} fix={fix} />);
    expect(row('S038').querySelector('[data-fix-item]')).toBeNull();
    fireEvent.click(row('ims/C05').querySelector('[data-fix-item]') as HTMLButtonElement);
    expect(fix.request).toHaveBeenCalledWith(['ims/C05'], false, expect.any(Function));
    fireEvent.click(document.querySelector('[data-fix-all]') as HTMLButtonElement);
    expect(fix.request).toHaveBeenLastCalledWith(['customer-return/C-PARTY-HIST2', 'ims/C05'], false, expect.any(Function));
    expect(document.querySelector('[data-fix-all]')?.textContent).toBe('보류 2건 모두 수정안 받기');
  });

  it('while a fix run works, shows it on the asked rows and keeps the buttons from starting another', () => {
    const fix = hooks();
    const { rerender } = render(<PlanPicker plan={PLAN} confirm={vi.fn()} fix={fix} />);
    fireEvent.click(row('ims/C05').querySelector('[data-fix-item]') as HTMLButtonElement);
    rerender(<PlanPicker plan={PLAN} confirm={vi.fn()} fix={{ ...fix, busy: true }} />);
    const button = row('ims/C05').querySelector('[data-fix-item]') as HTMLButtonElement;
    expect(button.textContent).toBe('수정안 만드는 중…');
    expect(button.disabled).toBe(true);
    expect((document.querySelector('[data-fix-all]') as HTMLButtonElement | null)?.disabled ?? true).toBe(true);
  });

  it('opens a proposal under its row with the original and the proposal compared, and applies it when approved', () => {
    const fix = hooks({ proposals: { [EDIT.id]: EDIT } });
    render(<PlanPicker plan={PLAN} confirm={vi.fn()} fix={fix} />);
    const panel = row(EDIT.id).nextElementSibling as HTMLTableRowElement;
    expect(panel.className).toBe('fix-row held');
    expect(row(EDIT.id).className).toBe('held has-fix');
    expect(panel.cells[0].colSpan).toBe(5);
    // One heading, with what changed and the hold reason it removes; the two texts are 원문 and 바꿀 내용.
    expect(panel.querySelector('.fix-head')?.textContent).toBe('수정 제안직원 이름을 역할로 바꿈해소한 보류 이유: 직원 이름 포함');
    expect([...panel.querySelectorAll('.fix-label')].map(el => el.textContent)).toEqual(['원문', '바꿀 내용']);
    const marked = (side: string, tag: string) => [...panel.querySelectorAll(`[data-side="${side}"] ${tag}`)].map(el => el.textContent).join('|');
    expect(marked('before', 'del')).toContain('홍길동');
    expect(marked('before', 'del')).toContain('김철수');
    expect(marked('after', 'ins')).toContain('입고');
    expect(panel.querySelector('[data-side="before"]')?.textContent).toBe(EDIT.original);
    expect(panel.querySelector('[data-side="after"]')?.textContent).toBe(EDIT.proposed);
    // Small buttons, 승인 first; no 취소, since the proposal is there from the start.
    const buttons = [...panel.querySelectorAll('.actions button')] as HTMLButtonElement[];
    expect(buttons.map(b => b.textContent)).toEqual(['승인', '다시 제안', '제외']);
    expect(buttons.every(b => b.classList.contains('mini'))).toBe(true);
    expect(buttons[0].classList.contains('primary')).toBe(true);
    // While the proposal is open the row has no 고치기 of its own.
    expect(row(EDIT.id).querySelector('[data-fix-item]')).toBeNull();
    fireEvent.click(panel.querySelector('[data-fix-approve]') as HTMLButtonElement);
    expect(fix.apply).toHaveBeenCalledWith([{ run: EDIT.run, id: EDIT.id }], expect.any(Function));
  });

  it('with several proposals applies the approved ones once the others are decided, or at once on request', () => {
    const fix = hooks({ proposals: { [EDIT.id]: EDIT, [EXCLUDE.id]: EXCLUDE } });
    render(<PlanPicker plan={PLAN} confirm={vi.fn()} fix={fix} />);
    // An exclude proposal offers no approval.
    const second = row(EXCLUDE.id).nextElementSibling as HTMLTableRowElement;
    expect(second.querySelector('[data-fix-approve]')).toBeNull();
    expect(second.textContent).toContain('고칠 수 없는 이유: 보안 세부를 빼면 남는 내용이 없음');
    fireEvent.click(row(EDIT.id).nextElementSibling?.querySelector('[data-fix-approve]') as HTMLButtonElement);
    expect(fix.apply).not.toHaveBeenCalled();
    expect(row(EDIT.id).textContent).toContain('수정안 승인함');
    expect(document.querySelector('.fix-apply')?.textContent).toContain('승인한 수정안 1건 · 정하지 않은 수정안 1건');
    // Leaving the other item out decides the last one: the approved proposal is applied.
    fireEvent.click(second.querySelector('[data-fix-exclude]') as HTMLButtonElement);
    expect(fix.apply).toHaveBeenCalledWith([{ run: EDIT.run, id: EDIT.id }], expect.any(Function));
    expect(row(EXCLUDE.id).querySelector('[data-state="excluded"]')?.textContent).toBe('이번 공유에서 제외');
    expect(box(EXCLUDE.id).checked).toBe(false);
  });

  it('applies approved proposals early with 지금 반영, and undoes an approval', () => {
    const fix = hooks({ proposals: { [EDIT.id]: EDIT, [EXCLUDE.id]: EXCLUDE } });
    render(<PlanPicker plan={PLAN} confirm={vi.fn()} fix={fix} />);
    fireEvent.click(row(EDIT.id).nextElementSibling?.querySelector('[data-fix-approve]') as HTMLButtonElement);
    fireEvent.click(row(EDIT.id).nextElementSibling?.querySelector('[data-fix-undo]') as HTMLButtonElement);
    expect(document.querySelector('.fix-apply')).toBeNull();
    fireEvent.click(row(EDIT.id).nextElementSibling?.querySelector('[data-fix-approve]') as HTMLButtonElement);
    fireEvent.click(document.querySelector('[data-fix-apply]') as HTMLButtonElement);
    expect(fix.apply).toHaveBeenCalledWith([{ run: EDIT.run, id: EDIT.id }], expect.any(Function));
  });

  it('제외 sets a proposal aside and changes nothing, 되돌리기 brings it back; 다시 제안 asks for a different one', () => {
    const fix = hooks({ proposals: { [EDIT.id]: EDIT } });
    render(<PlanPicker plan={PLAN} confirm={vi.fn()} fix={fix} />);
    fireEvent.click(row(EDIT.id).nextElementSibling?.querySelector('[data-fix-exclude]') as HTMLButtonElement);
    expect(row(EDIT.id).nextElementSibling?.className).not.toContain('fix-row');
    expect(fix.apply).not.toHaveBeenCalled();
    expect(box(EDIT.id).checked).toBe(false);
    expect(row(EDIT.id).querySelector('[data-state="excluded"]')).not.toBeNull();
    fireEvent.click(row(EDIT.id).querySelector('[data-unexclude]') as HTMLButtonElement);
    expect(row(EDIT.id).nextElementSibling?.className).toBe('fix-row held');
    expect(box(EDIT.id).checked).toBe(false);
    fireEvent.click(row(EDIT.id).nextElementSibling?.querySelector('[data-fix-again]') as HTMLButtonElement);
    expect(fix.request).toHaveBeenCalledWith([EDIT.id], true, expect.any(Function));
    // The rejected proposal is put aside while the next one is made.
    expect(row(EDIT.id).nextElementSibling?.className).not.toContain('fix-row');
  });

  it('keeps the proposal inside its item: no line between them, 12px around the box, small buttons at the right', () => {
    expect(rule(css, '.plan-table tr.has-fix > td')).toBe('.plan-table tr.has-fix > td { border-bottom: none; }');
    expect(rule(css, '.plan-table tr.fix-row > td')).toContain('padding: 3px 10px 12px 50px;');
    expect(rule(css, '.fix-review')).toContain('padding: 12px; border: 1px solid var(--line);');
    expect(rule(css, '.fix-foot .actions')).toContain('margin: 0 0 0 auto;');
    const phone = block('max-width: 640px');
    expect(rule(phone, '.table-scroll > table.list.plan-table > tbody > tr.has-fix')).toBe(
      '.table-scroll > table.list.plan-table > tbody > tr.has-fix { border-bottom: none; padding-bottom: 0; }');
    expect(rule(phone, '.table-scroll > table.list.plan-table > tbody > tr.fix-row')).toContain('padding: 12px 0 12px 30px; border-bottom: 1px solid var(--line);');
    // The buttons are not stretched into a grid on a phone.
    expect(phone).not.toContain('.fix-review .actions');
  });

  it('confirms only the picked items, a held one picked on purpose included', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const confirm = vi.fn(async () => {});
    render(<PlanPicker plan={PLAN} confirm={confirm} />);
    fireEvent.click(box('ims/C05'));
    fireEvent.click(document.querySelector('[data-review]') as HTMLButtonElement);
    expect(document.querySelector('[data-review-box]')?.textContent).toContain('보류 · 보안 세부(인증 검사 범위)');
    fireEvent.click(document.querySelector('[data-go]') as HTMLButtonElement);
    expect(confirm).toHaveBeenCalledWith({ selection: { add: ['customer-return/C-PARTY-PRESCAN', 'ims/C05', 'S038'], remove: [] } }, expect.any(Function));
  });

  it('on a phone turns the rows into cards: id first, the sentence under it, the proposal in a card of its own', () => {
    const phone = block('max-width: 640px');
    expect(rule(phone, '.plan-table .plan-msg')).toBe('.plan-table .plan-msg { order: -3; flex: 1 0 100%; min-width: 0; }');
    expect(rule(phone, '.fix-diff')).toBe('.fix-diff { grid-template-columns: minmax(0, 1fr); }');
    expect(rule(phone, '.table-scroll > table.list.plan-table > tbody > tr.fix-row')).toContain('display: block;');
    // The shared card rules turn the header row into the select-all line and the id column into the card title.
    render(<PlanPicker plan={PLAN} confirm={vi.fn()} />);
    const cells = row('ims/C05').cells;
    expect([...cells].map(td => td.dataset.card ?? '')).toEqual(['check', 'main', '', 'type', 'state']);
    expect(cells[2].dataset.label).toBe('');
  });
});

describe('원문과 수정안 비교', () => {
  it('marks removed words in the original and added words in the proposal', () => {
    const { before, after } = diffWords('보고 홍길동, 담당 김철수', '보고·담당: 입고 담당자');
    const text = (list: typeof before, kind: string) => list.filter(p => p.kind === kind).map(p => p.text).join('|');
    // The words both share stay unmarked on both sides.
    expect(text(before, 'same').replace(/\|/g, '')).toBe(text(after, 'same').replace(/\|/g, ''));
    expect(text(before, 'same')).toContain('보고');
    expect(text(before, 'del')).toContain('홍길동');
    expect(text(before, 'del')).toContain('김철수');
    expect(text(after, 'ins')).toContain('입고');
    expect(text(after, 'ins')).toContain('담당자');
    expect(text(before, 'ins') + text(after, 'del')).toBe('');
    expect(before.map(p => p.text).join('')).toBe('보고 홍길동, 담당 김철수');
    expect(after.map(p => p.text).join('')).toBe('보고·담당: 입고 담당자');
  });

  it('keeps unchanged text unmarked', () => {
    expect(diffWords('같은 문장', '같은 문장')).toEqual({ before: [{ text: '같은 문장', kind: 'same' }], after: [{ text: '같은 문장', kind: 'same' }] });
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
    expect(rule(css, '.pick-row > .chip')).toBe('.pick-row > .chip { line-height: 20px; }');
    // Rows keep their own height in the scrolling list, so wrapped words never run over the next rows.
    expect(rule(css, '.picks > *')).toBe('.picks > * { flex: none; }');
  });
});
