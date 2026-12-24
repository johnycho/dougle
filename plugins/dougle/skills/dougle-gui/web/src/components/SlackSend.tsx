import { Fragment, useEffect, useId, useReducer, useRef, useState } from 'react';
import { shareImage } from '../../../../dougle-ask/assets/view.mjs';
import { api, errorCode, sleep, type Err } from '../lib/api';
import { shortWhen } from '../lib/format';
import { signed, slackPasteHtml, slackPasteText, slackPreviewHtml, threadText, toStandardMarkdown, withoutQuestionLink, withoutSources, withSignature } from '../lib/slackText';
import type { Destination, DestinationsState, Run, SendRecord } from '../lib/types';
import { CopyButton, ErrorBox, HintList, RunningIcon } from './ui';

// Old receipts must keep their original bytes. Strip the legacy header only for display.
export const reviewBody = (text: string) => text.replace(/^\[확인 필요\]\r?\n/, '');

export const destKind = (d: Partial<Destination>) => d.type === 'channel' ? '채널' : d.self ? '내 DM' : 'DM';

export function SendLine({ e }: { e: SendRecord }) {
  const at = e.at ? shortWhen(e.at) : '';
  const d = e.destination || {};
  if (e.error === 'slack_sender_setup') {
    return <div className="notice warn">{d.name} 전송을 시작하지 못했습니다. Codex에서 Slack MCP 연결과 권한을 확인해 주세요.</div>;
  }
  if (e.kind === 'slack_send_uncertain') {
    return <div className="notice warn">{`⚠️ 전송 여부 확인 필요: ${d.name || ''} · ${at}. Slack 에 실제로 게시됐는지 확인해 주세요. 게시되지 않았다면 "재전송"을 선택해 보낼 수 있습니다.`}</div>;
  }
  return (
    <div className="sent-line">📤 보냄: <strong>{d.name || ''}</strong> <span className="hint">{`${d.type === 'user' ? 'DM' : d.type === 'thread' ? '내 계정 스레드 답글' : '채널'} · ${at}${e.resend ? ' · 재전송' : ''}${e.sources ? ' · 출처 포함' : ''}`}</span>{e.permalink ? <>{' '}<a href={e.permalink} target="_blank" rel="noopener noreferrer">Slack 에서 보기</a></> : null}</div>
  );
}

// Under a finished ask: what was sent where, and the button that opens and closes the send panel. While the panel is
// open the sent lines stay as they were when it opened; closing the panel draws everything again from the run record.
export function SlackBar({ review, runId, sends, answerText, onRefresh, snapshot }: { review?: boolean; snapshot?: unknown; runId: string; sends: () => SendRecord[]; answerText: string; onRefresh: () => void }) {
  const [opened, setOpened] = useState<SendRecord[] | null>(null);
  const lines = opened || sends();
  const close = () => { setOpened(null); onRefresh(); };
  return (
    <>
      {lines.map((e, i) => <SendLine key={i} e={e} />)}
      <div className="actions">
        <button type="button" className="mini" data-slack-open="" aria-expanded={!!opened}
          onClick={() => opened ? close() : setOpened([...sends()])}>{opened ? 'Slack 전송 닫기' : 'Slack으로 전송'}</button>
      </div>
      {opened ? <div className="slack-compose">
        <SendPanel review={review} snapshot={snapshot} runId={runId} sends={sends} answerText={answerText} onClose={close} onFail={onRefresh} />
      </div> : null}
    </>
  );
}

class ReplyNotice extends Error {}

// The message is written for the person who asked, the way the channel relay's DM is: Dougle rewrites the answer in
// the same conversation (plain-language rules, no internal sources, the signature last). Unlike the relay DM it never
// starts with the link to the question: a first line that is only that link is taken out (withoutQuestionLink).
// The answer as it is stays available. Several destinations can be picked; each gets its own send and record.
export async function composeSlack(runId: string, onProgress?: (message: string) => void, onReview?: (review: boolean) => void): Promise<string> {
  let run = await api<Run>(`/api/runs/${runId}/slack-compose`, { body: {} });
  while (run.status === 'running') {
    if (run.reply_repairs && run.reply_reason) {
      onProgress?.(`질문자용 답변을 보완하고 있습니다. (${run.reply_repairs}회차) ${run.reply_reason}`);
    }
    await sleep(1500);
    run = await api<Run>(`/api/runs/${run.id}`);
  }
  if (run.status === 'failed' && run.reply_notice) throw new ReplyNotice(run.reply_notice);
  if (run.status !== 'done' || !run.result) throw new Error('compose_failed');
  onReview?.(!!run.review_required);
  return withoutQuestionLink(reviewBody(run.result).trim().replace(/^```[a-z]*\n?/, '').replace(/\n?```$/, '').trim());
}
async function waitRun(id: string): Promise<Run> {
  let run = await api<Run>(`/api/runs/${id}`);
  while (run.status === 'running') { await sleep(1500); run = await api<Run>(`/api/runs/${id}`); }
  return run;
}

// What a send panel can be sent to: at least one picked destination or a thread link.
export const hasTarget = (picked: number, threadLink: string) => !!(picked || threadLink);
const TARGET_HINT = '보낼 곳을 고르거나 스레드 링크를 넣어 주세요.';
const COMPOSING = 'Dougle이 질문자용 답변으로 정리하는 중입니다…';
const RAW_HINT = {
  summary: '질문하기 답변을 그대로 보냅니다.',
  points: ['마지막 줄에 ✦ dougle 을 붙입니다.', '출처 목록은 기본으로 빼고 보냅니다. "출처 목록 포함"을 켜면 넣습니다.'],
};
type Result = { d: Partial<Destination>; ok: boolean; e?: Err & { needed?: string } };

export function SendPanel({ review, runId, sends, answerText, onClose, onFail, snapshot }: {
  review?: boolean; snapshot?: unknown;
  runId: string; sends: () => SendRecord[]; answerText: string; onClose: () => void; onFail: () => void;
}) {
  const [draftReview, setDraftReview] = useState(false);
  const [progress, setProgress] = useState(COMPOSING);
  const [image, setImage] = useState('');
  const [approved, setApproved] = useState('');
  const [state, setState] = useState<DestinationsState | null>(null);
  const [loadError, setLoadError] = useState<Err | null>(null);
  // Each open panel has its own radio group, so a pick in one panel never unticks another panel's pick.
  const modeGroup = `mode-${useId()}`;
  // The panel's working values live in one record, read and written by the async steps (compose, send) as the
  // original panel did with its form fields; each change redraws.
  const m = useRef({
    picked: new Set<string>(), useThread: false, thread: '', mode: 'compose', sources: false,
    text: '', generated: '', composed: null as string | null, busy: false, placeholder: '',
    count: 'count' as 'count' | 'running' | { error: Err },
    view: 'edit', sending: false,
    syncSeq: 0, sentTo: [] as Destination[], others: [] as { name: string }[], ack: false, resend: false,
    results: null as Result[] | null,
  }).current;
  const [, redraw] = useReducer((x: number) => x + 1, 0);
  const threadRef = useRef<HTMLInputElement>(null);
  const list = state?.destinations || [];
  const listRef = useRef(list);
  listRef.current = list;

  const picked = () => listRef.current.filter(d => m.picked.has(d.id));
  const threadLink = () => (m.useThread ? m.thread.trim() : '');
  const fill = (value: string) => { m.generated = value; m.text = value; m.count = 'count'; redraw(); };
  // Switching what to send replaces the text; edits are asked about first.
  const regenerate = async (force: boolean): Promise<boolean> => {
    if (!force && m.text !== m.generated && !confirm('편집한 내용을 버리고 다시 만들까요?')) return false;
    const raw = m.mode === 'raw';
    if (raw) { fill(withSignature(m.sources ? answerText.trim() : withoutSources(answerText))); return true; }
    if (m.composed !== null) { fill(m.composed); return true; }
    m.busy = true;
    m.text = '';
    m.placeholder = '';
    setProgress(COMPOSING);
    m.count = 'running';
    redraw();
    try { m.composed = withSignature(toStandardMarkdown(await composeSlack(runId, setProgress, setDraftReview))); m.busy = false; fill(m.composed); }
    catch (e) { m.busy = false; m.placeholder = ''; m.count = { error: e as Err }; redraw(); }
    return true;
  };
  // Picking places or a thread draws the duplicate and internal-material warnings again, with their boxes unticked.
  const sync = () => {
    const ds = picked();
    m.sentTo = ds.filter(d => sends().some(e => (e.destination || {}).id === d.id));
    m.others = ds.filter(d => !(d.type === 'user' && d.self));
    if (threadLink()) m.others.push({ name: '스레드' });
    m.ack = false;
    m.resend = false;
    setApproved('');
    m.syncSeq++;
    redraw();
  };

  useEffect(() => {
    let live = true;
    api<DestinationsState>('/api/slack/destinations').then(s => {
      if (!live) return;
      (s.destinations || []).forEach(d => { if (d.id === s.default) m.picked.add(d.id); });
      listRef.current = s.destinations || [];
      setState(s);
      sync();
      regenerate(true);
    }, e => { if (live) { setLoadError(e); onFail(); } });
    return () => { live = false; };
    // The panel loads once when it opens.
  }, []);

  if (loadError) return <ErrorBox err={loadError} />;
  if (!state) return null;

  const showDup = m.sentTo.length > 0;
  const showWarn = m.others.length > 0;
  const target = hasTarget(picked().length, threadLink());
  const previewBody = m.text.trim();
  const reply = threadLink() ? threadText(previewBody) : undefined;
  const valid = signed(previewBody);
  const emptyReply = reply !== undefined && valid && !signed(reply);
  const imageChannel = (picked().length === 1 && !threadLink() && picked()[0].type === 'channel'
    ? picked()[0].target : !picked().length && threadLink().match(/^https:\/\/[a-z0-9-]+\.slack\.com\/archives\/([CGD][A-Z0-9]+)\/p/)?.[1]) || '';
  const approval = JSON.stringify([imageChannel, threadLink(), previewBody, reply, image]);
  const selfOnly = review || (m.mode === 'compose' && draftReview);
  const disabled = (selfOnly && (showWarn || picked().length !== 1)) || (!!image && (!imageChannel || approval !== approved || !state.image_upload)) || m.busy || !target || !valid || emptyReply || (showWarn && !m.ack) || (showDup && !m.resend);
  const n = m.text.length;

  const send = async () => {
    if (disabled) return;
    m.busy = true;
    const results: Result[] = [];
    // One connector run sends to the selected targets and writes each outcome to the original answer.
    const targets = picked();
    const link = threadLink();
    m.sending = true;
    redraw();
    try {
      const sending = await api<Run>(`/api/runs/${runId}/slack-send`, { body: {
        destinations: targets.map(d => d.id), text: previewBody, mode: m.mode,
        ...(image ? { image, approved_channel: imageChannel, approved_image: true } : {}),
        thread_link: link || undefined, thread_text: reply,
        resend: showDup && m.resend } });
      await waitRun(sending.id);
      const mine = (e: SendRecord) => (e.delivery_id || '').startsWith(`mcp-${sending.id}-`);
      const want = targets.length + (link ? 1 : 0);
      let records: SendRecord[] = [];
      for (let i = 0; i < 20 && records.length < want; i++) {
        records = ((await api<Run>(`/api/runs/${runId}`)).sends || []).filter(mine);
        if (records.length < want) await sleep(500);
      }
      records.forEach(e => results.push(e.kind === 'slack_send'
        ? { d: e.destination || {}, ok: true }
        : { d: e.destination || {}, ok: false, e: new Error(e.error === 'slack_sender_setup' ? e.error : 'delivery_uncertain') }));
      if (!records.length) results.push({ d: { name: '전송' }, ok: false, e: new Error('send_failed') });
    } catch (e) { results.push({ d: { name: '전송' }, ok: false, e: e as Err }); }
    m.busy = false;
    m.sending = false;
    if (!results.some(r => !r.ok)) { onClose(); return; }
    m.results = results;
    redraw();
  };

  const copy = async () => {
    const body = m.text.trim();
    const plain = slackPasteText(body);
    if (window.ClipboardItem && navigator.clipboard.write) {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([`<meta charset="utf-8">${slackPasteHtml(body)}`], { type: 'text/html' }),
        'text/plain': new Blob([plain], { type: 'text/plain' }) })]);
    } else {
      await navigator.clipboard.writeText(plain);
    }
  };

  // The preview draws the current text the way Slack shows a message sent from the connector (Markdown turned into
  // Slack's formatting, the sender line and the "다음을 사용하여 보냄" footer); it follows every change of the text,
  // including a switch of what to send while the preview is open.
  // Slack shows the message line by line, a blank line as an empty line. The preview once drew it as Markdown
  // paragraphs, whose blank lines were only a 4px paragraph margin, so it looked as if they were gone (0.8.84). It now
  // keeps the compact message layout: one line per line, a blank line a full empty line.
  const showView = (view: string) => { m.view = view; redraw(); };
  const composing = m.count === 'running';
  const previewThread = reply !== undefined && reply !== previewBody;
  const failed = (m.results || []).filter(r => !r.ok);

  return (
    <div className="panel confirm slack-panel">
      <label style={{ marginTop: 0 }}>보낼 곳 (여러 곳 고를 수 있음)</label>
      {list.length ? (
        <div className="row" style={{ margin: 0, gap: 6, flexWrap: 'wrap' }}>
          {list.map(d => (
            <label key={d.id} className="pick seg"><input type="checkbox" name="dest" value={d.id} checked={m.picked.has(d.id)}
              onChange={ev => { if (ev.target.checked) m.picked.add(d.id); else m.picked.delete(d.id); sync(); }} />{` ${d.name}`}{d.name === destKind(d) ? '' : <>{' '}<span className="hint">{destKind(d)}</span></>}</label>
          ))}
        </div>
      ) : <p className="hint" style={{ marginTop: 0 }}>저장한 보낼 곳이 없습니다. <a href="#/slack">Slack 전송 대상</a>에서 추가하거나, 아래에 스레드 링크를 넣어 주세요.</p>}
      <label className="pick" style={{ marginTop: 12 }}><input type="checkbox" name="use-thread" checked={m.useThread} onChange={ev => {
        m.useThread = ev.target.checked;
        if (m.useThread) setTimeout(() => threadRef.current?.focus());
        sync();
      }} /> 스레드에 답글 달기</label>
      <div data-thread-box="" hidden={!m.useThread}>
        <input type="text" name="thread" ref={threadRef} value={m.thread} onChange={ev => { m.thread = ev.target.value; sync(); }}
          placeholder="Slack 메시지 링크 (예: https://….slack.com/archives/C…/p…)" autoComplete="off" style={{ marginTop: 6, width: '100%' }} />
        <p className="hint" style={{ marginTop: 4 }}>그 스레드에 내 계정으로 답글을 답니다(내 Slack 연결 사용).<br />맨 앞의 원문 링크는 빼고, 링크 미리보기 없이 보냅니다.</p>
      </div>
      {selfOnly ? <p role="status" className="notice warn">본인 검토용 문안은 등록한 내 DM에만 보낼 수 있습니다.</p> : null}
      <label>보낼 내용</label>
      <div className="row" style={{ margin: 0, gap: 6, flexWrap: 'wrap' }} role="radiogroup">
        {[['compose', '질문자용 답변으로 정리'], ['raw', '답변 그대로']].map(([value, label]) => (
          <label key={value} className="pick seg"><input type="radio" name={modeGroup} data-mode={value} value={value} checked={m.mode === value} onChange={async () => {
            const before = m.mode;
            m.mode = value;
            redraw();
            if (!(await regenerate(false))) { m.mode = before; redraw(); }
          }} />{` ${label}`}</label>
        ))}
        <label className="hint sources-row" data-sources-row="" hidden={m.mode !== 'raw'}><input type="checkbox" name="sources" checked={m.sources} onChange={async ev => {
          m.sources = ev.target.checked;
          redraw();
          if (!(await regenerate(false))) { m.sources = !m.sources; redraw(); }
        }} /> 출처 목록 포함</label>
      </div>
      {m.mode === 'raw' ? <div data-mode-hint=""><HintList {...RAW_HINT} /></div> : null}
      <div className="row" style={{ margin: '6px 0 10px', gap: 6, flexWrap: 'wrap' }} role="tablist">
        <button type="button" className={`mini${m.view === 'edit' ? ' primary' : ''}`} data-view="edit" role="tab" aria-selected={m.view === 'edit'} onClick={() => showView('edit')}>편집</button>
        <button type="button" className={`mini${m.view === 'preview' ? ' primary' : ''}`} data-view="preview" role="tab" aria-selected={m.view === 'preview'} onClick={() => showView('preview')}>미리보기</button>
        {valid ? <span style={{ marginLeft: 'auto' }}><CopyButton copy={copy} /></span> : null}
      </div>
      <div className="slack-edit" hidden={m.view === 'preview'}>
        <textarea name="text" rows={12} value={m.text} placeholder={m.placeholder}
          onChange={ev => { setApproved(''); m.text = ev.target.value; m.count = 'count'; m.ack = false; redraw(); }} />
        {composing ? <div className="slack-composing" data-composing="" role="status"><RunningIcon /> {progress}</div> : null}
      </div>
      <div className="slack-preview" data-preview="" hidden={m.view !== 'preview'} style={{ marginTop: 0 }}>
        {previewThread ? <p className="hint" style={{ margin: '0 0 8px' }}>스레드 답글에는 첫 줄의 원문 링크를 빼고 보냅니다.</p> : null}
        <div className="slack-msg"><div className="slack-avatar" aria-hidden="true">나</div><div className="slack-body">
          <div className="slack-head"><b>내 계정</b> <span className="hint">지금</span></div>
          <div className="slack-text">{previewBody ? <div className="slack-lines" dangerouslySetInnerHTML={{ __html: slackPreviewHtml(previewBody) }} /> : <p className="hint">{composing ? <><RunningIcon /> {progress}</> : '보낼 내용이 없습니다.'}</p>}</div>
          </div></div>
      </div>
      {previewBody && !valid ? <div className="notice warn" role="alert">
        답변 마지막 줄에 ✦ dougle 서명이 한 번 있어야 복사하거나 전송할 수 있습니다.{' '}
        <button type="button" className="mini" onClick={() => { m.text = withSignature(m.text); m.ack = false; redraw(); }}>서명 복원</button>
      </div> : null}
      {emptyReply ? <p role="alert">원문 링크와 서명 사이에 답글을 입력해 주세요.</p> : null}
      <div className="hint" data-count="">
        {m.count === 'count' ? `${n.toLocaleString('ko-KR')}자${n > 5000 ? ' · Slack 메시지 하나는 5,000자까지라 보내지 못할 수 있습니다. 줄여 주세요.' : ''}`
          : m.count === 'running' ? null
          : m.count.error instanceof ReplyNotice ? <span className="notice bad" role="alert">{m.count.error.message}</span>
          : <><ErrorBox err={m.count.error} /><p className="hint">"답변 그대로"를 골라 보낼 수 있습니다.</p></>}
      </div>
      {!!snapshot && state.image_upload && <>
        <label><input type="checkbox" checked={!!image} disabled={m.busy || (!image && !imageChannel)}
          onChange={e => {
            setApproved('');
            setImage(e.target.checked ? shareImage(snapshot).toDataURL('image/png') : '');
          }} /> 조사 요약 이미지 첨부 (채널 또는 스레드 한 곳)</label>
        {image && <div>
          <p className="hint">파일 전송용 개인 Slack 계정으로 보냅니다. 아래 수신 대상과 실제 전송할 내용을 확인해 주세요.</p>
          <strong>{threadLink() || picked()[0]?.name} {imageChannel}</strong>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{reply || previewBody}</pre>
          <img alt="공유할 조사 항목별 건수" src={image} style={{ width: '100%', maxWidth: 450 }} />
          <label><input type="checkbox" disabled={!imageChannel || !valid || m.busy}
            checked={approved === approval} onChange={e => setApproved(e.target.checked ? approval : '')} />
            위 대상에 본문과 이미지를 함께 보내도록 승인합니다.</label>
        </div>}
      </>}
      <div data-dup="" key={`dup${m.syncSeq}`}>
        {showDup ? (
          <div className="notice warn">{`이미 보낸 기록이 있는 곳이 있습니다: ${m.sentTo.map(d => d.name).join(', ')}. 재전송하면 Slack 에 한 번 더 게시됩니다. `}
            <label style={{ alignItems: 'baseline', marginTop: 6 }}><input type="checkbox" name="resend" checked={m.resend} onChange={ev => { m.resend = ev.target.checked; redraw(); }} /> 그래도 재전송</label></div>
        ) : null}
      </div>
      <div data-warn="" key={`warn${m.syncSeq}`}>
        {showWarn ? (
          <div className="notice bad">이 답변에는 회사 내부 자료(코드, 문서, DB 조회 결과 등)가 들어 있을 수 있습니다.<br />더글은 이런 자료를 자동으로 가리지 않으니, 전송 전에 내용을 확인해 주세요.<br />게시 책임은 보내는 사람에게 있습니다.
            <label style={{ alignItems: 'baseline', marginTop: 6 }}><input type="checkbox" name="ack" checked={m.ack} onChange={ev => { m.ack = ev.target.checked; redraw(); }} />{` 내용을 확인했고, ${m.others.map(d => d.name).join(', ')}에 보내도 되는 내용입니다`}</label></div>
        ) : null}
      </div>
      <div className="actions">
        <span className="hint" data-target-hint="">{target ? '' : TARGET_HINT}</span>
        <button type="button" className="mini" data-cancel="" onClick={onClose}>취소</button>
        <button type="button" className="mini primary" data-send="" disabled={disabled} title={target ? '' : TARGET_HINT} onClick={send}>{m.sending ? <><RunningIcon /> 전송 중…</> : '전송'}</button>
      </div>
      <div data-result="">
        {failed.length ? <>
          {failed.map(({ d, e }, i) => {
            const code = errorCode(e as Err);
            return <Fragment key={i}><p><strong>{d.name}</strong></p><ErrorBox err={e as Err} />{e && typeof e !== 'string' && e.needed ? <p className="hint">필요한 권한: <code>{e.needed}</code></p> : null}{code === 'send_failed' ? <p className="hint">작업 기록에 "전송 여부 확인 필요"로 남습니다. Slack 에 실제로 게시됐는지 확인해 주세요.</p> : null}</Fragment>;
          })}
          {(m.results || []).some(r => r.ok) ? <p className="hint">{`보낸 곳: ${(m.results || []).filter(r => r.ok).map(r => r.d.name).join(', ')}. 취소를 누르면 창이 닫히고 보낸 기록이 보입니다.`}</p> : null}
        </> : null}
      </div>
    </div>
  );
}
