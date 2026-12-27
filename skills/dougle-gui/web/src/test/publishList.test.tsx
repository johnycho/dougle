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
  summary: "직원 이름을 '입고 운영 담당자'로 변경했습니다.", reason: '직원 이름 포함, 수정 필요',
};
const EXCLUDE: Proposal = {
  id: 'ims/C05', run: 'f1f1f1f1f1f1', action: 'exclude', original: '인증 검사 범위 세부', proposed: '', reason: '보안 세부를 지우면 남는 내용이 없어 고칠 수 없습니다.',
};

function hooks(over: Partial<FixHooks> = {}): FixHooks {
  return { proposals: {}, errors: [], busy: false, request: vi.fn(), apply: vi.fn(), ...over };
}
const row = (id: string) => document.querySelector(`tr[data-id="${id}"]`) as HTMLTableRowElement;
const box = (id: string) => row(id).querySelector('input[type=checkbox]') as HTMLInputElement;
const count = () => document.querySelector('[data-count="add"]')?.textContent;

describe('원격과 비교한 결과 표', () => {
  it('shows each item as a row: box, id, sentence, type, state; a held reason is a line under 변경 필요, not part of the sentence', () => {
    render(<PlanPicker plan={PLAN} confirm={vi.fn()} />);
    const heads = [...document.querySelectorAll('.plan-table thead th')].map(th => th.textContent);
    expect(heads.slice(1)).toEqual(['지식 ID', '내용', '타입', '상태']);
    expect(document.querySelectorAll('.plan-table tbody tr[data-id]')).toHaveLength(4);
    const held = row('customer-return/C-PARTY-HIST2');
    expect(held.className).toBe('held');
    expect([...held.cells].map(td => td.textContent)).toEqual([
      '', 'customer-return/C-PARTY-HIST2', '변경 전 반품 화면은 IMS 판매구분 API 를 따로 불러 표시했다', '추가', '변경 필요변경안 받기직원 이름 포함, 수정 필요']);
    // A plan written before the plain-wording rule keeps its reason as written.
    expect(held.querySelector('[data-state="held"]')?.className).toBe('chip warn');
    expect(held.querySelector('[data-reason]')?.textContent).toBe('직원 이름 포함, 수정 필요');
    expect(row('ims/C05').cells[3].textContent).toBe('변경');
    expect(row('S038').querySelector('.plan-id .chip')?.textContent).toBe('소스');
    expect(row('S038').querySelector('[data-state="ok"]')?.textContent).toBe('공유 가능');
    expect(row('S038').querySelector('[data-state="ok"]')?.className).toBe('chip ok');
    expect(document.querySelector('[data-held="add"]')?.textContent).toBe('변경 필요 2');
    expect(document.body.textContent).not.toMatch(/보류|빼|바꿈|바꿨|고치/);
  });

  it('names every type and state in plain words: 추가, 변경, 삭제; 공유 가능, 변경 필요, 확인 필요, 제외됨', () => {
    const plan: Plan = {
      add: [
        { id: 'a/new', change: 'new', statement: '새 지식', hold: '' },
        { id: 'a/both', change: 'conflict', statement: '양쪽에서 바뀐 지식', hold: '' },
        { id: 'a/held', change: 'changed', statement: '이유 없이 걸린 지식', hold: '보류' },
      ],
      remove: [
        { id: 'r/gone', statement: '지운 소스의 지식', reason: '소스를 정리했습니다.', hold: '' },
        { id: 'r/held', statement: '지우기 전에 볼 지식', hold: '다른 근거가 있어 지우기 전에 확인해야 합니다.' },
      ],
      kept: [],
    };
    render(<PlanPicker plan={plan} confirm={vi.fn()} />);
    const type = (id: string) => row(id).cells[3].textContent;
    expect([type('a/new'), type('a/both'), type('a/held'), type('r/gone')]).toEqual(['추가', '지식 충돌두 설명과 근거를 함께 보관합니다.', '변경', '삭제']);
    const state = (id: string) => row(id).querySelector('[data-state]')?.textContent;
    expect(state('a/new')).toBe('공유 가능');
    expect(state('r/gone')).toBe('공유 가능');
    expect(state('a/held')).toBe('변경 필요');
    // A hold with no reason says so in words rather than showing '보류'.
    expect(row('a/held').querySelector('[data-reason]')?.textContent).toBe('검토에서 변경이 필요하다고 표시됐지만 이유가 적혀 있지 않습니다.');
    // A held removal has nothing to fix.
    expect(state('r/held')).toBe('확인 필요');
    expect(row('r/held').querySelector('[data-fix-item]')).toBeNull();
    expect(document.querySelector('[data-held="remove"]')?.textContent).toBe('확인 필요 1');
  });

  it('keeps the header row in view while the table scrolls in its own box', () => {
    expect(rule(css, '.plan-scroll')).toContain('overflow: auto;');
    expect(rule(css, '.plan-scroll')).toContain('max-height:');
    expect(rule(css, '.plan-scroll > table.list > thead th')).toContain('position: sticky; top: 0;');
  });

  it('locks held items for both individual clicks and select-all', () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<PlanPicker plan={PLAN} confirm={vi.fn()} />);
    expect(box('customer-return/C-PARTY-HIST2').checked).toBe(false);
    expect(box('ims/C05').checked).toBe(false);
    expect(box('S038').checked).toBe(true);
    expect(count()).toBe('2/4');
    fireEvent.click(box('ims/C05'));
    expect(ask).not.toHaveBeenCalled();
    expect(box('ims/C05').disabled).toBe(true);
    expect(box('ims/C05').checked).toBe(false);
    expect(count()).toBe('2/4');
    // Clearing and selecting all again picks only the items that are not held.
    const all = document.querySelector('[data-all="add"]') as HTMLInputElement;
    fireEvent.click(all);
    expect(count()).toBe('0/4');
    fireEvent.click(all);
    expect(count()).toBe('2/4');
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks for a proposal for one held item or for all of them', () => {
    const fix = hooks();
    render(<PlanPicker plan={PLAN} confirm={vi.fn()} fix={fix} />);
    expect(row('S038').querySelector('[data-fix-item]')).toBeNull();
    fireEvent.click(row('ims/C05').querySelector('[data-fix-item]') as HTMLButtonElement);
    expect(fix.request).toHaveBeenCalledWith(['ims/C05'], false, expect.any(Function));
    fireEvent.click(document.querySelector('[data-fix-all]') as HTMLButtonElement);
    expect(fix.request).toHaveBeenLastCalledWith(['customer-return/C-PARTY-HIST2', 'ims/C05'], false, expect.any(Function));
    expect(document.querySelector('[data-fix-all]')?.textContent).toBe('2건 모두 변경안 받기');
    expect(document.querySelector('.hold-bar')?.textContent).toContain('변경이 필요한 항목 2건은 수정 전에는 공유할 수 없습니다.');
  });

  it('while a fix run works, shows it on the asked rows and keeps the buttons from starting another', () => {
    const fix = hooks();
    const { rerender } = render(<PlanPicker plan={PLAN} confirm={vi.fn()} fix={fix} />);
    fireEvent.click(row('ims/C05').querySelector('[data-fix-item]') as HTMLButtonElement);
    rerender(<PlanPicker plan={PLAN} confirm={vi.fn()} fix={{ ...fix, busy: true }} />);
    const button = row('ims/C05').querySelector('[data-fix-item]') as HTMLButtonElement;
    expect(button.textContent).toBe('변경안 만드는 중…');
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
    // One heading with what was fixed; the problem is the row's own reason, so it is not repeated. The two texts are
    // 변경 전 and 변경 후.
    expect(panel.querySelector('.fix-head')?.textContent).toBe("변경 제안직원 이름을 '입고 운영 담당자'로 변경했습니다.");
    expect([...panel.querySelectorAll('.fix-label')].map(el => el.textContent)).toEqual(['변경 전', '변경 후']);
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
    // The note's path: '노트' and the path side by side, the path breaking only after a slash, never inside a name.
    const path = panel.querySelector('.fix-path') as HTMLElement;
    expect([...path.children].map(el => el.tagName)).toEqual(['SPAN', 'CODE']);
    expect(path.textContent).toBe(`노트${EDIT.path}`);
    expect(path.querySelector('code')?.innerHTML).toBe('knowledge/<wbr>customer-return.md');
    expect(rule(css, '.fix-foot .fix-path')).toContain('display: inline-flex;');
    expect(rule(css, '.fix-foot .fix-path code')).toContain('overflow-wrap: break-word; word-break: normal;');
    // While the proposal is open the row has no 고치기 of its own.
    expect(row(EDIT.id).querySelector('[data-fix-item]')).toBeNull();
    fireEvent.click(panel.querySelector('[data-fix-approve]') as HTMLButtonElement);
    expect(fix.apply).toHaveBeenCalledWith([{ run: EDIT.run, id: EDIT.id }], expect.any(Function));
    // Sent to be applied and compared again.
    expect(row(EDIT.id).querySelector('[data-state]')?.textContent).toBe('다시 확인 중');
  });

  it('says why a proposal changes the item (변경한 이유) only when the row and the summary do not already say it', () => {
    const other = { ...EDIT, reason: '담당자 이름이 근거 줄에 남아 있었습니다.' };
    render(<PlanPicker plan={PLAN} confirm={vi.fn()} fix={hooks({ proposals: { [EDIT.id]: other } })} />);
    expect(document.querySelector('.fix-reason')?.textContent).toBe('변경한 이유: 담당자 이름이 근거 줄에 남아 있었습니다.');
    cleanup();
    render(<PlanPicker plan={PLAN} confirm={vi.fn()} fix={hooks({ proposals: { [EDIT.id]: { ...EDIT, summary: '', reason: '직원 이름 포함, 수정 필요.' } } })} />);
    expect(document.querySelector('.fix-reason')).toBeNull();
  });

  it('with several proposals applies the approved ones once the others are decided, or at once on request', () => {
    const fix = hooks({ proposals: { [EDIT.id]: EDIT, [EXCLUDE.id]: EXCLUDE } });
    render(<PlanPicker plan={PLAN} confirm={vi.fn()} fix={fix} />);
    // An exclude proposal offers no approval.
    const second = row(EXCLUDE.id).nextElementSibling as HTMLTableRowElement;
    expect(second.querySelector('[data-fix-approve]')).toBeNull();
    expect(second.querySelector('.fix-head strong')?.textContent).toBe('제외 제안');
    expect(second.textContent).toContain('제외하는 이유: 보안 세부를 지우면 남는 내용이 없어 고칠 수 없습니다.');
    fireEvent.click(row(EDIT.id).nextElementSibling?.querySelector('[data-fix-approve]') as HTMLButtonElement);
    expect(fix.apply).not.toHaveBeenCalled();
    expect(row(EDIT.id).querySelector('[data-state]')?.textContent).toBe('변경 승인함');
    expect(document.querySelector('.fix-apply')?.textContent).toContain('변경안 1건을 승인했고 1건은 아직 정하지 않았습니다.');
    // Leaving the other item out decides the last one: the approved proposal is applied.
    fireEvent.click(second.querySelector('[data-fix-exclude]') as HTMLButtonElement);
    expect(fix.apply).toHaveBeenCalledWith([{ run: EDIT.run, id: EDIT.id }], expect.any(Function));
    expect(row(EXCLUDE.id).querySelector('[data-state="excluded"]')?.textContent).toBe('제외됨');
    expect(row(EXCLUDE.id).querySelector('[data-state="excluded"]')?.className).toBe('chip');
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

  it('cannot confirm a held item even after a click', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const confirm = vi.fn(async () => {});
    render(<PlanPicker plan={PLAN} confirm={confirm} />);
    fireEvent.click(box('ims/C05'));
    fireEvent.click(document.querySelector('[data-review]') as HTMLButtonElement);
    expect(document.querySelector('[data-review-box]')?.textContent).not.toContain('ims/C05');
    expect(document.querySelector('[data-review-box] h3')?.textContent).toBe('올릴 지식 2개');
    fireEvent.click(document.querySelector('[data-go]') as HTMLButtonElement);
    expect(confirm).toHaveBeenCalledWith({ selection: { add: ['customer-return/C-PARTY-PRESCAN', 'S038'], remove: [] } }, expect.any(Function));
  });

  it('on a phone turns the rows into cards: id first, the sentence under it, the proposal in a card of its own', () => {
    const phone = block('max-width: 640px');
    expect(rule(phone, '.plan-table .plan-msg')).toBe('.plan-table .plan-msg { order: -3; flex: 1 0 100%; min-width: 0; }');
    expect(rule(phone, '.fix-diff')).toBe('.fix-diff { grid-template-columns: minmax(0, 1fr); }');
    expect(rule(phone, '.table-scroll > table.list.plan-table > tbody > tr.fix-row')).toContain('display: block;');
    // A held item's state takes the card's width: the badge beside its label, the reason on the line under it.
    expect(rule(phone, '.table-scroll > table.list.plan-table > tbody > tr > td.plan-state:has([data-reason])')).toContain('flex: 1 0 100%;');
    expect(rule(phone, '.plan-table .state-box > .state-reason')).toContain('display: block;');
    expect(rule(css, '.plan-table .state-reason')).toContain('flex: 1 0 100%;');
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

it('only sends references for explicitly selected questions, even across searches', async () => {
  const calls = stubFetch({
    '/api/overview': { bindings: [] }, '/api/topics': [],
    '/api/question-history': ['입고', '재고', '출고'].map((question, i) => ({
      question, updated: 1, scope: '센터', case: 'general', answer: '확정', ref: String(i),
    })),
  });
  const ui = render(<PagePublish />);
  const submit = await ui.findByText('전체 변경사항 비교') as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.click(ui.getByText('입고'));
  fireEvent.change(ui.getByLabelText('질문 검색'), { target: { value: '출고' } });
  fireEvent.click(ui.getByText('출고'));
  fireEvent.change(ui.getByLabelText('대상 저장소'), { target: { value: 'org/team' } });
  fireEvent.change(ui.getByLabelText('공유할 지식 패키지'), { target: { value: 'center' } });
  await act(async () => { fireEvent.click(submit); });
  expect(calls.find(c => c.url === '/api/runs')?.body).toMatchObject({ kind: 'publish', history_refs: ['0', '2'] });
});

it('requires a deliberate choice for a team correction, even after select all', () => {
  const plan = { ...PLAN, add: [...PLAN.add, {id: 'S001/C03', change: 'resolution', statement: '검수 후 확정됩니다.', reason: '입고 규정 개정본'}] };
  render(<PlanPicker plan={plan} confirm={vi.fn()} />);
  const all = document.querySelector('[data-all="add"]') as HTMLInputElement;
  fireEvent.click(all);
  fireEvent.click(all);
  expect(box('S001/C03').checked).toBe(false);
  fireEvent.click(box('S001/C03'));
  expect(box('S001/C03').checked).toBe(true);
  fireEvent.click(document.querySelector('[data-review]') as HTMLButtonElement);
  expect(document.querySelector('[data-review-box]')?.textContent).toContain('입고 규정 개정본');
});

it('preselects safe removals, warns before sending, and respects opt-out', () => {
  const confirm = vi.fn();
  const plan = { ...PLAN, remove: [{id:'C', statement:'삭제한 자료'}, {id:'D', statement:'보류', hold:'확인 필요'}],
    kept:[{id:'E', statement:'팀원 수정본', reason:'동료가 변경했습니다.'}] };
  const ui = render(<PlanPicker plan={plan} confirm={confirm} />);
  expect(box('C').checked).toBe(true);
  expect(box('D').checked).toBe(false);
  expect(box('D').disabled).toBe(true);
  expect(row('E')).toBeNull();
  fireEvent.click(ui.getByText('반영'));
  expect(document.querySelector('[data-review-box]')?.textContent).toContain('백업한 뒤 삭제');
  expect(confirm).not.toHaveBeenCalled();
  fireEvent.click(box('C'));
  expect(ui.queryByText('이대로 반영')).toBeNull();
  fireEvent.click(ui.getByText('반영'));
  fireEvent.click(ui.getByText('이대로 반영'));
  expect(confirm).toHaveBeenCalledWith({selection: {add: expect.any(Array), remove: []}}, expect.any(Function));
});

it.each([false, true])('compares the full package without a deletion-only request (explicit %s)', async explicit => {
  const calls = stubFetch({
    '/api/overview': {bindings: [{repository: 'github.com/org/knowledge', project: 'receiving'}]},
    '/api/topics': [], '/api/question-history': [],
  });
  const ui = render(<PagePublish />);
  const button = await ui.findByText('전체 변경사항 비교');
  if (explicit) fireEvent.click(ui.getByLabelText('패키지 전체 비교'));
  await act(async () => { fireEvent.click(button); });
  const body = calls.find(c => c.url === '/api/runs')?.body;
  expect(body).toMatchObject({kind: 'publish', input: expect.stringContaining('receiving 지식 패키지에서 패키지 전체를 비교해 주세요.')});
  expect(body).not.toHaveProperty('history_refs');
});

it.each([false, true])('checks both inputs for a new package and respects topic selection (%s)', async selectTopic => {
  const calls = stubFetch({
    '/api/overview': {bindings: []}, '/api/topics': [{title: '입고', claims: 1}], '/api/question-history': [],
  });
  const ui = render(<PagePublish />);
  const button = await ui.findByText('전체 변경사항 비교') as HTMLButtonElement;
  const repo = ui.getByLabelText('대상 저장소');
  const pkg = ui.getByLabelText('공유할 지식 패키지');
  fireEvent.change(repo, {target: {value: 'org/team'}});
  fireEvent.change(pkg, {target: {value: ' '}});
  expect(button.disabled).toBe(true);
  fireEvent.change(repo, {target: {value: ' '}});
  fireEvent.change(pkg, {target: {value: 'center'}});
  expect(button.disabled).toBe(true);
  fireEvent.change(repo, {target: {value: 'org/team'}});
  expect(button.disabled).toBe(false);
  if (selectTopic) fireEvent.click(ui.getByText('입고'));
  await act(async () => { fireEvent.click(button); });
  const body = calls.find(c => c.url === '/api/runs')?.body;
  expect(body).toEqual({kind: 'publish', input: 'org/team의 center 지식 패키지에서 ' +
    (selectTopic ? '다음 토픽만 공유해 주세요. 입고' : '패키지 전체를 비교해 주세요.')});
});

it('keeps independent items, prunes dependants and shows the confirmed deletion count', () => {
  const confirm = vi.fn();
  const ui = render(<PlanPicker plan={{ revision: 'v1', add: [
    { id: 'A', statement: '재고 문서', kind: 'source' },
    { id: 'B', statement: '재고 복구 조건', requires: ['A'] },
    { id: 'C', statement: '반품 규칙', requires: ['B'] },
    { id: 'D', statement: '입고 절차' },
  ], remove: [{ id: 'E', statement: '지난 규칙' }], kept: [] }} confirm={confirm} />);
  const box = (id: string) => ui.getByLabelText(id + ' 선택') as HTMLInputElement;
  fireEvent.click(box('A'));
  expect(box('B').checked || box('C').checked).toBe(false);
  expect(box('B').disabled && box('C').disabled && box('D').checked).toBe(true);
  fireEvent.click(box('A'));
  expect(box('B').checked || box('B').disabled).toBe(false);
  fireEvent.click(ui.getByText('반영'));
  fireEvent.click(ui.getByText('삭제 1건 포함하여 게시'));
  expect(confirm).toHaveBeenCalledWith({selection: {revision: 'v1', add: ['A', 'D'], remove: ['E']}}, expect.any(Function));
});

it('keeps structural holds out of editing and selection while other candidates are available', () => {
  const plan = { ...PLAN, add: [PLAN.add[0], { ...PLAN.add[2], structural: true, hold: '문단 대응 불명확' }] };
  render(<PlanPicker plan={plan} confirm={vi.fn()} fix={hooks({ proposals: { 'ims/C05': EXCLUDE } })} />);
  expect(box('ims/C05').disabled).toBe(true);
  expect(row('ims/C05').textContent).toContain('확인 필요문단 대응 불명확');
  expect(document.querySelector('[data-fix-item], [data-fix-for], .hold-bar')).toBeNull();
  expect(count()).toBe('1/2');
  expect(box(PLAN.add[0].id).checked).toBe(true);
});
