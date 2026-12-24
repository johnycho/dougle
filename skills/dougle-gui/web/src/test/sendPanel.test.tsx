import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasTarget, SendPanel, SlackBar } from '../components/SlackSend';
import { stubFetch } from './fetchStub';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const RUN = 'aaaaaaaaaaaa';
const COMPOSED = '*기존과 달라진 점*\n• *저장 방식:* 한 번에\n\n*✦ dougle*';
const panel = async (destinations: object, result = COMPOSED) => {
  const calls = stubFetch({
    '/api/slack/destinations': destinations,
    [`/api/runs/${RUN}/slack-compose`]: { id: 'ffffffffffff', status: 'done', result },
  });
  await act(async () => { render(<SendPanel runId={RUN} sends={() => []} answerText={'답변 [1]\n\n**출처**\n1. a'} onClose={() => {}} onFail={() => {}} />); });
  return calls;
};
const send = () => document.querySelector('[data-send]') as HTMLButtonElement;
const q = <T extends Element>(sel: string) => document.querySelector(sel) as unknown as T;

describe('Slack send panel targets', () => {
  it('needs a destination or a thread link', () => {
    expect(hasTarget(0, '')).toBe(false);
    expect(hasTarget(0, 'https://x.slack.com/archives/C1/p1')).toBe(true);
    expect(hasTarget(2, '')).toBe(true);
  });

  it('keeps sending disabled with no destination and no thread, and opens the thread link on its checkbox', async () => {
    await panel({ default: null, destinations: [] });
    expect(screen.getByText(/저장한 보낼 곳이 없습니다/)).toBeTruthy();
    expect(send().disabled).toBe(true);
    expect(q('[data-target-hint]').textContent).toBe('보낼 곳을 고르거나 스레드 링크를 넣어 주세요.');
    expect(q<HTMLDivElement>('[data-thread-box]').hidden).toBe(true);
    fireEvent.click(q('input[name=use-thread]'));
    expect(q<HTMLDivElement>('[data-thread-box]').hidden).toBe(false);
    fireEvent.change(q('input[name=thread]'), { target: { value: 'https://x.slack.com/archives/C1/p1700000000000000' } });
    expect(q('[data-target-hint]').textContent).toBe('');
    // A thread is someone else's place: the internal-material check comes first.
    expect(send().disabled).toBe(true);
    // Its long label wraps; the checkbox stays on the first line.
    expect((q('input[name=ack]').closest('label') as HTMLLabelElement).style.alignItems).toBe('baseline');
    fireEvent.click(q('input[name=ack]'));
    expect(send().disabled).toBe(false);
    fireEvent.click(q('input[name=use-thread]'));
    expect(send().disabled).toBe(true);
  });

  it('starts with the default destination, needs no check for my own DM, and fills the editor in standard Markdown', async () => {
    const calls = await panel({ default: 'd1', destinations: [
      { id: 'd1', name: '내 DM', type: 'user', target: 'U1', self: true }, { id: 'd2', name: '#문의', type: 'channel', target: 'C1' }] });
    expect(calls.some(c => c.url.endsWith('/slack-compose'))).toBe(true);
    expect(q<HTMLTextAreaElement>('textarea[name=text]').value).toBe('**기존과 달라진 점**\n- **저장 방식:** 한 번에\n\n**✦ dougle**');
    expect(q<HTMLInputElement>('input[name=dest][value=d1]').checked).toBe(true);
    expect(q('input[name=ack]')).toBeNull();
    expect(send().disabled).toBe(false);
    fireEvent.click(q('input[name=dest][value=d2]'));
    expect(send().disabled).toBe(true);
    expect(screen.getByText(/#문의에 보내도 되는 내용입니다/)).toBeTruthy();
    fireEvent.click(q('input[name=dest][value=d1]'));
    fireEvent.click(q('input[name=dest][value=d2]'));
    expect(send().disabled).toBe(true);
    expect(q('[data-target-hint]').textContent).toBe('보낼 곳을 고르거나 스레드 링크를 넣어 주세요.');
  });

  it('signs generated text and blocks unsigned edits until the signature is restored', async () => {
    const calls = await panel({ default: 'd1', destinations: [{ id: 'd1', name: '내 DM', type: 'user', target: 'U1', self: true }] }, '답변');
    const edit = q<HTMLTextAreaElement>('textarea[name=text]');
    expect(edit.value).toBe('답변\n\n**✦ dougle**');
    fireEvent.change(edit, { target: { value: '수정한 답변' } });
    expect(send().disabled).toBe(true);
    expect(q('[data-copy]')).toBeNull();
    fireEvent.click(send());
    expect(calls.some(c => c.url.endsWith('/slack-send'))).toBe(false);
    fireEvent.click(screen.getByText('서명 복원'));
    expect(edit.value).toBe('수정한 답변\n\n**✦ dougle**');
    expect(send().disabled).toBe(false);
    expect(q('[data-copy]')).not.toBeNull();
  });

  it('checks the thread body after removing the question link', async () => {
    await panel({ default: null, destinations: [] });
    const link = 'https://x.slack.com/archives/C1/p1700000000000000';
    fireEvent.click(q('input[name=use-thread]'));
    fireEvent.change(q('input[name=thread]'), { target: { value: link } });
    fireEvent.change(q('textarea[name=text]'), { target: { value: link + '\n\n**✦ dougle**' } });
    fireEvent.click(q('input[name=ack]'));
    expect(send().disabled).toBe(true);
    expect(screen.getByText(/원문 링크와 서명 사이/)).toBeTruthy();
  });

  it.each(['compose', 'raw'])('sends the selected %s policy with the reviewed text', async mode => {
    const calls = await panel({ default: 'd1', destinations: [{ id: 'd1', name: '내 DM', type: 'user', target: 'U1', self: true }] });
    if (mode === 'raw') await act(async () => { fireEvent.click(q('input[data-mode=raw]')); });
    const text = q<HTMLTextAreaElement>('textarea[name=text]').value;
    await act(async () => { fireEvent.click(send()); });
    expect(calls.find(c => c.url.endsWith('/slack-send'))?.body).toMatchObject({ mode, text });
  });

  it('sends the answer as it is without its sources, signed, in raw mode', async () => {
    await panel({ default: 'd1', destinations: [{ id: 'd1', name: '내 DM', type: 'user', target: 'U1', self: true }] });
    await act(async () => { fireEvent.click(q('input[data-mode=raw]')); });
    expect(q<HTMLTextAreaElement>('textarea[name=text]').value).toBe('답변\n\n**✦ dougle**');
    expect(q<HTMLLabelElement>('[data-sources-row]').hidden).toBe(false);
  });

  it('keeps the Slack preview in step with a switch of what to send', async () => {
    await panel({ default: 'd1', destinations: [{ id: 'd1', name: '내 DM', type: 'user', target: 'U1', self: true }] });
    fireEvent.click(q('[data-view=preview]'));
    expect(q('[data-preview] .slack-text').textContent).toContain('기존과 달라진 점');
    await act(async () => { fireEvent.click(q('input[data-mode=raw]')); });
    const shown = q('[data-preview] .slack-text').textContent || '';
    expect(shown).toContain('답변');
    expect(shown).not.toContain('기존과 달라진 점');
    expect(shown).toContain('✦ dougle');
  });
});

describe('Slack send panel message for the asker', () => {
  it('never starts with the link to the question, even when the written message put it first', async () => {
    stubFetch({
      '/api/slack/destinations': { default: 'd1', destinations: [{ id: 'd1', name: '내 DM', type: 'user', target: 'U1', self: true }] },
      [`/api/runs/${RUN}/slack-compose`]: { id: 'ffffffffffff', status: 'done',
        result: '<https://x.slack.com/archives/C1/p1700000000000000>\n\n안녕하세요.\n\n**✦ dougle**' },
    });
    await act(async () => { render(<SendPanel runId={RUN} sends={() => []} answerText="답변" onClose={() => {}} onFail={() => {}} />); });
    expect(q<HTMLTextAreaElement>('textarea[name=text]').value).toBe('안녕하세요.\n\n**✦ dougle**');
    expect(screen.queryByText('선택한 답변을 같은 대화에서 질문자용으로 다시 정리합니다. 채널 문의 DM과 같은 답변 형식을 사용합니다.')).toBeNull();
    for (const rule of ['존댓말로 씁니다.', '내부 근거(조사 근거, 출처 목록)는 넣지 않습니다.',
      '질문(스레드) 링크는 넣지 않습니다.', '마지막 줄은 ✦ dougle 입니다.']) expect(screen.queryByText(rule)).toBeNull();
    expect(q('[data-mode-hint]')).toBeNull();
    expect(q<HTMLLabelElement>('[data-sources-row]').hidden).toBe(true);
    for (const button of ['[data-cancel]', '[data-send]']) expect(q(button).classList.contains('mini')).toBe(true);
    await act(async () => { fireEvent.click(q('input[data-mode=raw]')); });
    expect(screen.getByText('질문하기 답변을 그대로 보냅니다.')).toBeTruthy();
    expect(screen.getByText('마지막 줄에 ✦ dougle 을 붙입니다.')).toBeTruthy();
    expect(screen.getByText(/출처 목록은 기본으로 빼고 보냅니다/)).toBeTruthy();
    expect(q<HTMLLabelElement>('[data-sources-row]').hidden).toBe(false);
    await act(async () => { fireEvent.click(q('input[data-mode=compose]')); });
    expect(q('[data-mode-hint]')).toBeNull();
    expect(q<HTMLLabelElement>('[data-sources-row]').hidden).toBe(true);
  });
});

describe('Slack send button', () => {
  it('opens the send panel and closes it again on a second press', async () => {
    stubFetch({
      '/api/slack/destinations': { default: 'd1', destinations: [{ id: 'd1', name: '내 DM', type: 'user', target: 'U1', self: true }] },
      [`/api/runs/${RUN}/slack-compose`]: { id: 'ffffffffffff', status: 'done', result: COMPOSED },
    });
    const onRefresh = vi.fn();
    render(<SlackBar runId={RUN} sends={() => []} answerText="답변" onRefresh={onRefresh} />);
    const button = q<HTMLButtonElement>('[data-slack-open]');
    await act(async () => { fireEvent.click(button); });
    expect(q('.slack-panel')).not.toBeNull();
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    await act(async () => { fireEvent.click(button); });
    expect(q('.slack-panel')).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(onRefresh).toHaveBeenCalled();
  });
});

describe('Slack message being written', () => {
  it('shows the repair count and safe reason outside the draft', async () => {
    stubFetch({
      '/api/slack/destinations': { destinations: [] },
      [`/api/runs/${RUN}/slack-compose`]: { id: 'ffffffffffff', status: 'running', result: 'private-packet',
        reply_repairs: 3, reply_reason: '수량이나 한도 정보가 답변에서 빠졌습니다.' },
      '/api/runs/ffffffffffff': { status: 'done', result: COMPOSED },
    });
    await act(async () => { render(<SendPanel runId={RUN} sends={() => []} answerText="답변" onClose={() => {}} onFail={() => {}} />); });
    expect(q('.slack-edit [data-composing]').textContent).toContain('3회차');
    expect(q('.slack-edit [data-composing]').textContent).toContain('수량이나 한도');
    expect(q<HTMLTextAreaElement>('textarea[name=text]').value).toBe('');
    expect(document.body.textContent).not.toContain('private-packet');
  });

  it('shows the turning hourglass in the middle of the empty message box', async () => {
    stubFetch({
      '/api/slack/destinations': { default: 'd1', destinations: [{ id: 'd1', name: '내 DM', type: 'user', target: 'U1', self: true }] },
      [`/api/runs/${RUN}/slack-compose`]: { id: 'ffffffffffff', status: 'running', result: '' },
      '/api/runs/ffffffffffff': { id: 'ffffffffffff', status: 'running', result: '' },
    });
    await act(async () => { render(<SendPanel runId={RUN} sends={() => []} answerText="답변" onClose={() => {}} onFail={() => {}} />); });
    const shown = q('.slack-edit [data-composing]');
    expect(shown?.textContent).toContain('정리하는 중');
    expect(shown?.querySelector('.spin')).not.toBeNull();
    expect(q<HTMLTextAreaElement>('textarea[name=text]').placeholder).toBe('');
  });
});

describe('what to send', () => {
  it('keeps each open panel\'s pick when another panel picks', async () => {
    stubFetch({
      '/api/slack/destinations': { default: 'd1', destinations: [{ id: 'd1', name: '내 DM', type: 'user', target: 'U1', self: true }] },
      [`/api/runs/${RUN}/slack-compose`]: { id: 'ffffffffffff', status: 'done', result: COMPOSED },
    });
    await act(async () => { render(<><SendPanel runId={RUN} sends={() => []} answerText="답변" onClose={() => {}} onFail={() => {}} />
      <SendPanel runId={RUN} sends={() => []} answerText="답변" onClose={() => {}} onFail={() => {}} /></>); });
    const radios = (value: string) => [...document.querySelectorAll<HTMLInputElement>(`input[data-mode=${value}]`)];
    expect(radios('compose').map(r => r.checked)).toEqual([true, true]);
    await act(async () => { fireEvent.click(radios('raw')[1]); });
    expect(radios('compose').map(r => r.checked)).toEqual([true, false]);
    expect(radios('raw').map(r => r.checked)).toEqual([false, true]);
    // Picking back in the same panel moves its pick and leaves none unticked.
    await act(async () => { fireEvent.click(radios('compose')[1]); });
    expect(radios('compose').map(r => r.checked)).toEqual([true, true]);
  });
});

describe('Slack send panel copy', () => {
  const read = (blob: Blob) => new Promise<string>(done => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsText(blob); });
  it('aligns the middle explanation under step two in preview and both clipboard formats', async () => {
    const items: Record<string, Blob>[] = [];
    vi.stubGlobal('ClipboardItem', class { constructor(public parts: Record<string, Blob>) { items.push(parts); } });
    vi.stubGlobal('navigator', { ...navigator, clipboard: { write: vi.fn(async () => {}) } });
    const text = '*처리 순서*\n1. 작업을 멈춰 주세요.\n2. 담당자에게 요청해 주세요.\n이미 시작했다면 수량도 알려 주세요.\n3. 다시 만들어 주세요.\n*✦ dougle*';
    await panel({ default: null, destinations: [] }, text);
    fireEvent.click(q('[data-view=preview]'));
    const second = '담당자에게 요청해 주세요.<br>이미 시작했다면 수량도 알려 주세요.';
    expect(q('[data-preview] ol > li:nth-child(2)').innerHTML).toBe(second);
    await act(async () => { fireEvent.click(q('[data-copy]')); });
    expect(await read(items[0]['text/html'])).toContain('<li>' + second + '</li><li>다시 만들어 주세요.</li></ol>');
    expect(await read(items[0]['text/plain'])).toContain('2. 담당자에게 요청해 주세요.\n   이미 시작했다면 수량도 알려 주세요.\n3. 다시 만들어 주세요.\n**✦ dougle**');
  });

  it('puts the Slack text on the plain clipboard and the same lines as HTML on the HTML one', async () => {
    const items: Record<string, Blob>[] = [];
    vi.stubGlobal('ClipboardItem', class { constructor(public parts: Record<string, Blob>) { items.push(parts); } });
    vi.stubGlobal('navigator', { ...navigator, clipboard: { write: vi.fn(async () => {}), writeText: vi.fn() } });
    await panel({ default: null, destinations: [] });
    fireEvent.change(q('textarea[name=text]'), { target: { value: '## 제목\n- 항목\n다음 줄\n\n1. 번호\n\n**✦ dougle**' } });
    await act(async () => { fireEvent.click(q('[data-copy]')); });
    expect(items).toHaveLength(1);
    expect(await read(items[0]['text/plain'])).toBe('**제목**\n- 항목\n\n다음 줄\n\n1. 번호\n\n**✦ dougle**');
    expect(await read(items[0]['text/html'])).toBe('<meta charset="utf-8"><div><strong>제목</strong><br><ul><li>항목</li></ul>다음 줄<br>&nbsp;<br><ol><li>번호</li></ol>&nbsp;<br><strong>✦ dougle</strong></div>');
  });
});

describe('Slack send panel preview lines', () => {
  it('shares outside marker space by depth even for skipped numbers and narrow screens', async () => {
    await panel({ default: null, destinations: [] }, '- 항목\n  - 하위\n3. 시작\n123456789. 끝  \n   설명\n\n**✦ dougle**');
    fireEvent.click(q('[data-view=preview]'));
    const lines = q('[data-preview] .slack-lines');
    const lists = lines.querySelectorAll<HTMLElement>('div > ul, div > ol');
    expect(lists).toHaveLength(2);
    for (const list of lists) expect(list.style.paddingInlineStart).toContain('9ch');
    expect(lines.querySelector('ul ul')?.hasAttribute('style')).toBe(false);
    expect(lines.querySelector('ol[start="3"] > li[value="123456789"]')?.innerHTML).toBe('끝<br>설명');
    const css = (await import('../app.css?raw')).default;
    expect(css).toMatch(/\.slack-lines ul, \.slack-lines ol\s*\{\s*list-style-position: outside;\s*padding-inline-start:/);
    expect(css).not.toContain('list-style-position: inside');
    expect(css).toContain('.slack-lines { overflow-wrap: anywhere;');
  });

  it('shows a blank line as a full empty line, the way Slack shows the message', async () => {
    await panel({ default: 'd1', destinations: [{ id: 'd1', name: '내 DM', type: 'user', target: 'U1', self: true }] });
    fireEvent.change(q('textarea[name=text]'), { target: { value: '첫 문단\n\n**소제목**\n- 항목\n\n끝' } });
    fireEvent.click(q('[data-view=preview]'));
    const lines = q('[data-preview] .slack-text .slack-lines');
    expect(lines.innerHTML).toBe('<div>첫 문단<br>&nbsp;<br><strong>소제목</strong><br><ul><li>항목</li></ul>&nbsp;<br>끝</div>');
    expect(q('[data-preview] .slack-text p')).toBeNull();
  });
});

it('keeps section spacing and wrapped list items in both the preview and the outgoing payload', async () => {
  const text = '안녕하세요, 확인한 내용 안내드립니다.\n신청 가능합니다.\n\n**조치**\n1. 조건이라면\n   확인해 주세요.\n2. 신청해 주세요.\n\n**✦ dougle**';
  const calls = await panel({ default: 'd1', destinations: [{ id: 'd1', name: '내 DM', type: 'user', target: 'U1', self: true }] }, text);
  fireEvent.click(q('[data-view=preview]'));
  expect(q('[data-preview] .slack-lines').innerHTML).toContain('<div>안녕하세요, 확인한 내용 안내드립니다.<br>신청 가능합니다.<br>&nbsp;<br><strong>조치</strong><br><ol><li>조건이라면<br>확인해 주세요.</li><li>신청해 주세요.</li></ol>&nbsp;<br>');
  await act(async () => { fireEvent.click(send()); });
  expect(calls.find(c => c.url.endsWith('/slack-send'))?.body).toMatchObject({ text });
});

it('shows the fixed Korean reply notice without displaying the raw failed result', async () => {
  const notice = '유효 기간이나 소요 시간 정보가 서로 일치하지 않습니다. Slack에 보내지 않았습니다.';
  stubFetch({
    '/api/slack/destinations': { destinations: [] },
    [`/api/runs/${RUN}/slack-compose`]: { status: 'failed', result: 'private-packet', reply_notice: notice },
  });
  await act(async () => { render(<SendPanel runId={RUN} sends={() => []} answerText="답변" onClose={() => {}} onFail={() => {}} />); });
  expect(screen.getByRole('alert').textContent).toBe(notice);
  expect(document.body.textContent).not.toContain('private-packet');
  expect(send().disabled).toBe(true);
});

it.each(['compose', 'raw'])('previews tables and sends the unchanged editor Markdown in %s mode', async mode => {
  const text = '**제목**\n\n1. 확인\n   세부 사항\n2. 다음\n\n| 키 | 값 |\n| --- | --- |\n| 가\\|나 | `a|b` |\n\n**✦ dougle**';
  const calls = await panel({ default: 'd1', destinations: [{ id: 'd1', name: '테스트', type: 'user', target: 'U1', self: true }] }, text);
  if (mode === 'raw') {
    await act(async () => { fireEvent.click(q('input[data-mode=raw]')); });
    fireEvent.change(q('textarea[name=text]'), { target: { value: text } });
  }
  fireEvent.click(q('[data-view=preview]'));
  expect(q('[data-preview] table td code').textContent).toBe('a|b');
  expect(q('[data-preview] ol li').innerHTML).toBe('확인<br>세부 사항');
  await act(async () => { fireEvent.click(send()); });
  expect(calls.find(c => c.url.endsWith('/slack-send'))?.body).toMatchObject({ text, mode });
});
