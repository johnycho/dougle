import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { destKind } from '../components/SlackSend';
import { ErrorBox, ListTable, PencilIcon, RefreshIcon, RunningIcon, tok, Loading } from '../components/ui';
import { api, message, sleep, type Err } from '../lib/api';
import { CHECK_LABEL, CHECK_VALUE, CONNECTION_LABEL, KEYCHAIN_COMMANDS } from '../lib/labels';
import { destId } from '../lib/slackText';
import type { Destination, DestinationsState } from '../lib/types';
import { useLoad } from './Knowledge';

// ---- Slack: the optional dougle-bot, saved destinations, sending ask results ------
// Every bot action runs one `dougle-bot` subcommand on the server. Tokens are never asked for here: the page only
// shows the terminal commands for the Keychain.
const START_WAIT_SECONDS = 110;
// The bot's status JSON differs between bot versions, so it is read loosely.
type Any = any;

function ChecksTable({ checks }: { checks?: Record<string, string> }) {
  const rows = Object.entries(checks || {});
  if (!rows.length) return null;
  return <ListTable className="pkg-info"><tbody>{rows.map(([k, v]) => {
    const [cls, label] = CHECK_VALUE[v] || ['', v];
    return <tr key={k}><th>{tok(CHECK_LABEL[k] || k)}</th><td><span className={`chip ${cls}`}>{label}</span></td></tr>;
  })}</tbody></ListTable>;
}
function BotStateChip({ s }: { s: Any }) {
  if (s.configured === false) return <span className="chip warn">설정 전</span>;
  if (s.healthy) return <span className="chip ok">실행 중 · Slack 연결됨</span>;
  if (s.state === 'checking' || s.state === 'starting') return <span className="chip warn"><RunningIcon /> 시작 점검 중</span>;
  if (s.state === 'blocked') return <span className="chip bad">시작하지 못함</span>;
  if (s.running) return <span className="chip warn">실행 중 · 연결 확인 필요</span>;
  return <span className="chip">중지됨</span>;
}
function TokenGuide({ commands }: { commands: string[] | null }) {
  return (
    <>
      <div className="notice warn">이 화면에서는 토큰을 받지 않습니다.<ul>
        <li><strong>Mac 터미널</strong>에서 아래 명령을 실행합니다.</li>
        <li>macOS 가 토큰을 물으면 xoxb 봇 토큰과 xapp 앱 토큰을 하나씩 직접 입력합니다. 입력한 글자는 화면에 보이지 않습니다.</li>
        <li>토큰을 명령 뒤에 붙이거나, 대화창이나 이 화면에 붙여 넣지 마세요.</li></ul></div>
      <pre>{(commands && commands.length ? commands : KEYCHAIN_COMMANDS).join('\n')}</pre>
      <p className="hint">다시 등록할 때는 설치한 dougle-bot 스킬 폴더에서 <code>scripts/bot.sh secrets set bot</code> (또는 <code>app</code>)을 터미널로 실행해 주세요. 토큰 종류까지 확인합니다.<br />등록한 뒤 이 화면에서 "점검"을 누르면 등록됐는지 보여 줍니다.</p>
    </>
  );
}
const Notice = ({ cls, children }: { cls: string; children: ReactNode }) => <div className={`notice ${cls}`}>{children}</div>;

// The bot panel's last action message, kept across redraws (and visits) until the next action replaces it.
let botNote: ReactNode = null;

function BotPanel({ initial }: { initial: Any }) {
  const [view, setView] = useState<{ data: Any; note: ReactNode; seq: number; busy: boolean }>({ data: initial, note: botNote, seq: 0, busy: false });
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const drawBot = (data: Any) => setView(v => ({ data, note: botNote, seq: v.seq + 1, busy: false }));
  const refreshBot = async (note?: ReactNode) => {
    if (note !== undefined) botNote = note;
    try { drawBot(await api('/api/bot')); } catch (e) { botNote = <ErrorBox err={e as Err} />; drawBot(null); }
  };
  // Runs one action with the buttons disabled; `done` turns the result into the message shown above the panel's details.
  const botAction = async (name: string, body: object, done: (r: Any) => ReactNode) => {
    setView(v => ({ ...v, busy: true, note: <p className="hint"><RunningIcon /> 실행 중입니다…</p> }));
    try { const r = await api(`/api/bot/${name}`, { body }); await refreshBot(done(r)); return r; }
    catch (e) { await refreshBot(<ErrorBox err={e as Err} />); return null; }
  };
  // Channel and reply mode changes need a stopped bot; the person decides whether to stop it now.
  const changeWithStop = async (name: string, body: object, running: boolean) => {
    const what = name === 'channel' ? '채널 추가' : '답변 방식 변경';
    const ok = (r: Any) => {
      const stopped = r.stopped ? ' 적용하려고 봇을 중지했습니다. 준비되면 "시작"을 눌러 주세요.' : '';
      return name === 'channel'
        ? <Notice cls="ok">채널을 추가했습니다.{stopped} 그 채널에서 <code>/invite @dougle</code> 을 실행한 뒤 "온라인" 점검으로 읽기 권한을 확인해 주세요. 기존 키체인 토큰을 그대로 씁니다.</Notice>
        : <Notice cls="ok">답변 방식을 변경했습니다. 다음 시작부터 적용됩니다.{stopped}</Notice>;
    };
    if (!running) return botAction(name, body, ok);
    if (!confirm(`봇이 실행 중입니다. ${what}은 봇을 중지한 상태에서만 할 수 있습니다.\n지금 중지하고 진행할까요?\n\n- 진행 중인 문의는 처리를 마친 뒤 종료합니다.\n- 다시 시작하려면 "시작"을 직접 눌러야 합니다.`)) return;
    return botAction(name, { ...body, stop_first: true }, ok);
  };
  // Start, then follow the startup checks for up to START_WAIT_SECONDS, as the bot skill does.
  const botStart = async (allowUnverified: boolean) => {
    const r = await botAction('start', { allow_unverified: allowUnverified }, () => <p className="hint"><RunningIcon /> 시작 점검 중입니다…</p>);
    if (!r) return;
    const res = r.result || {};
    if (res.started === false && res.checks) {
      return refreshBot(<><Notice cls="bad">시작 전 점검을 통과하지 못했습니다. 아래 항목을 고친 뒤 재시작해 주세요.</Notice><ChecksTable checks={res.checks} />{res.checks.bot_token !== 'present' || res.checks.app_token !== 'present' ? <TokenGuide commands={null} /> : null}</>);
    }
    const begin = Date.now();
    for (;;) {
      let data: Any;
      try { data = await api('/api/bot'); } catch (e) { return refreshBot(<ErrorBox err={e as Err} />); }
      const s = (data.bot && data.bot.status) || {};
      const elapsed = Math.round((Date.now() - begin) / 1000);
      if (s.healthy && !s.update_required) return refreshBot(<Notice cls="ok">시작했습니다. 등록한 채널의 새 멘션을 받습니다. 기본은 자동 답변이며, 검토 모드로 설정했다면 담당자 승인 뒤 게시합니다.</Notice>);
      if (s.healthy && s.update_required) return refreshBot(<Notice cls="warn">이전 버전이 실행 중입니다. 새 버전을 쓰려면 중지 후 재시작해 주세요.</Notice>);
      if (!s.running && (s.state === 'blocked' || s.state === 'stopped')) return refreshBot('');
      if (elapsed >= START_WAIT_SECONDS) return refreshBot(<Notice cls="warn">아직 시작 점검 중입니다. 잠시 뒤 "상태 새로고침"으로 확인해 주세요. 점검이 끝나기 전에는 시작이 완료된 것이 아닙니다.</Notice>);
      botNote = <p className="hint"><RunningIcon />{` ${(s.startup && s.startup.message) || '시작 점검 중입니다.'} (${elapsed}초 경과, 최대 ${START_WAIT_SECONDS}초 확인)`}</p>;
      drawBot(data);
      await sleep(2000);
      if (!mounted.current) return;
    }
  };
  return (
    <div className="panel" id="bot-panel">
      <BotContent key={view.seq} data={view.data} note={view.note} busy={view.busy}
        actions={{ refreshBot, botAction, changeWithStop, botStart }} />
    </div>
  );
}

interface Actions {
  refreshBot: (note?: ReactNode) => Promise<void>;
  botAction: (name: string, body: object, done: (r: Any) => ReactNode) => Promise<Any>;
  changeWithStop: (name: string, body: object, running: boolean) => Promise<Any>;
  botStart: (allowUnverified: boolean) => Promise<unknown>;
}

function BotContent({ data, note, busy, actions }: { data: Any; note: ReactNode; busy: boolean; actions: Actions }) {
  const online = useRef<HTMLInputElement>(null);
  const channel = useRef<HTMLInputElement>(null);
  const [guide, setGuide] = useState<string[] | null | 'loading'>('loading');
  const [guideLoaded, setGuideLoaded] = useState(false);
  const [repair, setRepair] = useState(false);
  const head = <h2 style={{ marginTop: 0 }}>dougle-bot</h2>;
  const noteBox = <div id="bot-note">{note}</div>;
  if (!data) return <>{head}{noteBox}</>;
  const b = data.bot;
  const refresh = <div className="row"><button type="button" className="with-icon refresh-btn" data-bot="refresh" title="재확인" aria-label="재확인" disabled={busy} onClick={() => actions.refreshBot('')}><RefreshIcon />재확인</button></div>;
  // The GUI finds the bot runner of the same plugin; a runtime it has not prepared yet reports runtime_installed false.
  if (!b.installed || (b.status && b.status.runtime_installed === false)) {
    return <>{head}<p>Slack 봇 실행 환경이 아직 없습니다. Claude Code 에서 <code>/dougle:dougle-bot</code> 을 실행하면 아래 순서로 안내합니다.</p>
      <ol><li>실행 환경 준비</li><li>Slack 앱 토큰 등록(터미널에서 키체인에 저장)</li><li>채널 등록</li></ol><p>준비를 마친 뒤 아래 "재확인"을 눌러 주세요.</p>{noteBox}{refresh}</>;
  }
  if (b.error) return <>{head}<div className="notice bad">{`상태를 읽지 못했습니다. ${message(b.error)}`}</div>{noteBox}{refresh}</>;
  const s = b.status;
  if (s.configured === false) return <BotSetup head={head} note={noteBox} busy={busy} actions={actions} />;
  const doctor = data.doctor;
  const startup = s.startup;
  const optional = startup && startup.phase === 'optional_connections' && !s.running;
  const activity = new Map<string, Any>((s.recent_activity || []).map((a: Any) => [a.inquiry_id, a]));
  const active = (s.active_inquiries || []).map((q: Any) => {
    const a = activity.get(q.id);
    return <li key={q.id}>{tok(`문의 #${q.id} · ${q.status}${a ? ` · ${a.label} (관측 ${a.observed_clock})` : ''}`)}</li>;
  });
  const failures = (s.recent_inquiry_failures || []).length;
  const tokens = doctor && doctor.checks ? ['bot_token', 'app_token'].map((k, i) => {
    const [cls, label] = CHECK_VALUE[doctor.checks[k]] || ['', doctor.checks[k] || '확인 안 함'];
    return <Fragment key={k}>{i ? ' ' : ''}<span className={`chip ${cls}`}>{`${CHECK_LABEL[k]} ${label}`}</span></Fragment>;
  }) : <span className="hint">"점검"을 누르면 키체인에 등록됐는지 보여 줍니다.</span>;
  const review = s.reply_mode === 'review';
  const mode = () => {
    const to = review ? 'automatic' : 'review';
    const text = to === 'review'
      ? '검토 모드로 변경할까요? 다음 시작부터 답변은 담당자가 DM 카드에서 승인한 뒤에만 게시됩니다.'
      : '자동 답변으로 변경할까요? 다음 시작부터 확인된 답변을 원래 스레드에 바로 게시합니다. 이미 승인 대기 중인 답변은 자동으로 게시하지 않습니다.';
    if (confirm(text)) actions.changeWithStop('reply-mode', { mode: to }, s.running);
  };
  const rows: [string, ReactNode][] = [
    ['상태', <><BotStateChip s={s} />{s.version ? <>{' '}<span className="chip">{`v${s.version}`}</span></> : null}{s.running_version && s.running_version !== s.version ? <>{' '}<span className="chip">{`실행 중 v${s.running_version}`}</span></> : null}</>],
    ['받는 채널', (s.channels || []).length ? s.channels.map((c: string, i: number) => <Fragment key={i}>{i ? ' ' : ''}<code>{c}</code></Fragment>) : <span className="chip bad">없음</span>],
    ['내부 확인 담당자', s.approver ? <code>{s.approver}</code> : '-'],
    ['답변 방식', <>{review ? <><span className="chip warn">검토 모드</span> 답변을 담당자가 승인한 뒤 게시</> : <><span className="chip ok">자동 답변</span> 확인된 답변을 원래 스레드에 바로 게시</>} <button type="button" className="mini" data-bot="mode" disabled={busy} onClick={mode}>{review ? '자동 답변으로 변경' : '검토 모드로 변경'}</button></>],
    ['토큰', tokens],
  ];
  if (s.running) rows.push(['처리 중 문의', active.length ? <ul>{active}</ul> : '없음']);
  if (failures) rows.push(['최근 실패·확인 필요', <>{`${failures}건 `}<span className="hint">아래 전체 상태에서 오류 코드를 볼 수 있습니다.</span></>]);
  if (s.heartbeat && s.running) rows.push(['마지막 신호', tok(new Date(s.heartbeat * 1000).toLocaleTimeString('ko-KR', { hour12: false }))]);
  const stop = async () => {
    if (!confirm('봇을 중지할까요?\n\n- 진행 중인 문의는 처리를 마친 뒤 종료합니다.\n- 이미 Slack 에 보낸 요청은 취소하지 않습니다.\n- 중지된 동안 들어온 새 멘션은 다시 시작해도 가져오지 않습니다.\n- 설정·토큰·기록은 그대로 둡니다.')) return;
    await actions.botAction('stop', {}, r => r.result.state === 'stopped' ? <Notice cls="ok">중지했습니다.</Notice>
      : <Notice cls="warn">진행 중 작업을 마무리하는 중입니다. 잠시 뒤 상태를 재확인해 주세요.</Notice>);
  };
  const doctorRun = () => {
    const on = !!online.current?.checked;
    actions.botAction('doctor', { online: on }, () => <Notice cls="ok">점검을 마쳤습니다. 아래 결과를 확인해 주세요.{on ? '' : ' Slack 채널 읽기까지 보려면 "온라인"을 켜고 다시 점검해 주세요.'} 점검은 AI 를 실행하거나 Slack 에 글을 쓰지 않습니다.</Notice>);
  };
  const doctorBad = doctor && doctor.checks && Object.values(doctor.checks as Record<string, string>).some(v => (CHECK_VALUE[v] || [])[0] === 'bad');
  const connections = startup && (startup.connections === null ? <li>이번 Claude 실행이 연결 상태를 보고하지 않았습니다(미확인).</li>
    : (startup.connections || []).map((c: Any, i: number) => <li key={i}><code>{c.name}</code>{` ${CONNECTION_LABEL[c.status] || c.status}`}</li>));
  return (
    <>
      {head}
      {s.update_required ? <div className="notice warn">새 버전 실행 환경이 준비됐지만 이전 버전이 실행 중입니다. 중지한 뒤 재시작해야 새 버전이 적용됩니다.</div> : null}
      {startup && !s.healthy ? <div className={`notice ${s.state === 'blocked' ? 'bad' : 'warn'}`}>{startup.message}</div> : null}
      {optional ? (
        <div className="panel confirm"><strong>확인이 필요한 자료 연결</strong><ul>{connections}</ul>
          <p className="hint">{`${startup.scope || ''} "미확인(대기)"은 실패가 확인된 것이 아니라 아직 확인되지 않은 상태입니다.`}</p>
          <div className="row"><button type="button" data-bot="repair" disabled={busy} aria-expanded={repair} onClick={() => setRepair(!repair)}>연결 복구 후 시작</button><button type="button" data-bot="unverified" disabled={busy} onClick={() => {
            if (confirm('미확인 자료 연결을 둔 채 이번 한 번만 시작할까요? 그 연결이 필요한 질문은 개발자 확인으로 넘어갈 수 있습니다. 이 선택은 다음 시작에 남지 않습니다.')) actions.botStart(true);
          }}>미확인 연결을 둔 채 시작</button></div>
          <div id="repair-guide">{repair ? <p className="hint">봇이 쓰는 Claude 명령으로 봇의 작업 폴더에서 Claude 를 실행한 뒤 <code>/mcp</code>에서 표시된 연결을 복구하거나, 그 서비스의 로그인 화면에서 다시 로그인해 주세요.<br />복구한 뒤 "시작"을 누르면 처음부터 다시 점검합니다.</p> : null}</div></div>
      ) : null}
      <ListTable className="pkg-info"><tbody>{rows.map(([k, v]) => <tr key={k}><th>{tok(k)}</th><td>{v}</td></tr>)}</tbody></ListTable>
      <div className="row tools">
        <button type="button" className="primary" data-bot="start" disabled={busy || s.running} onClick={() => actions.botStart(false)}>시작</button>
        <button type="button" className="danger" data-bot="stop" disabled={busy || !s.running} onClick={stop}>중지</button>
        <button type="button" data-bot="doctor" disabled={busy} onClick={doctorRun}>점검</button>
        <label className="hint" style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><input type="checkbox" id="doctor-online" ref={online} /> 온라인(Slack 채널 읽기까지)</label>
        <button type="button" className="icon-btn refresh-btn" data-bot="refresh" title="상태 새로고침" aria-label="상태 새로고침" disabled={busy} onClick={() => actions.refreshBot('')}><RefreshIcon /></button>
      </div>
      {noteBox}
      {doctor ? <details open={!!doctorBad} style={{ marginTop: 12 }}><summary>{`마지막 점검 결과 (${doctor.online ? '온라인' : '로컬'}, ${new Date(doctor.at * 1000).toLocaleTimeString('ko-KR', { hour12: false })})`}</summary><ChecksTable checks={doctor.checks} /></details> : null}
      <form className="row" id="channel-add" style={{ marginTop: 12, flexWrap: 'wrap' }} onSubmit={ev => {
        ev.preventDefault();
        const value = (channel.current?.value || '').trim();
        if (value) actions.changeWithStop('channel', { channel: value }, s.running);
      }}><input type="text" name="channel" ref={channel} placeholder="채널 URL 또는 ID (C… / G…)" autoComplete="off" style={{ flex: '1 1 200px', minWidth: 0 }} /><button disabled={busy}>채널 추가</button></form>
      <details id="token-guide" onToggle={async ev => {
        if (!(ev.currentTarget as HTMLDetailsElement).open || guideLoaded) return;
        setGuideLoaded(true);
        let commands: string[] | null = null;
        try { commands = (await api('/api/bot/secrets-guide')).commands; } catch (_) { /* the fixed commands below */ }
        setGuide(commands);
      }}><summary>토큰 등록 안내 (터미널에서 직접 입력)</summary><div className="guide-body">{guide === 'loading' ? <p className="hint"><RunningIcon /> 불러오는 중입니다…</p> : <TokenGuide commands={guide} />}</div></details>
      <details><summary>전체 상태 (JSON)</summary><pre>{JSON.stringify(s, null, 2)}</pre></details>
    </>
  );
}

function BotSetup({ head, note, busy, actions }: { head: ReactNode; note: ReactNode; busy: boolean; actions: Actions }) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <>
      {head}<p>처음 한 번 설정합니다. 토큰은 여기서 받지 않습니다. 아래 값은 비밀이 아닌 설정이며 <code>dougle-bot setup</code> 으로 저장합니다. 설정만으로 봇을 시작하지 않습니다.</p>
      <form id="bot-setup" className="panel" ref={form} onSubmit={ev => {
        ev.preventDefault();
        const f = form.current as HTMLFormElement & Record<string, HTMLInputElement>;
        const channels = f.channels.value.split(/[\s,]+/).filter(Boolean);
        actions.botAction('setup', { approver: f.approver.value.trim(), channels, claude: f.claude.value.trim() },
          () => <Notice cls="ok">설정을 저장했습니다. 토큰을 등록했다면 "점검"으로 확인한 뒤 "시작"을 눌러 주세요.</Notice>);
      }}>
        <label>내부 확인 담당자 Slack 사용자 ID (U…)</label><input type="text" name="approver" placeholder="U0123ABCD" autoComplete="off" />
        <label>받을 채널 URL 또는 ID (한 줄에 하나)</label><textarea name="channels" placeholder="https://회사.slack.com/archives/C0123ABCD"></textarea>
        <label>평소 쓰는 Claude 실행 명령</label><input type="text" name="claude" defaultValue="claude" autoComplete="off" />
        <p className="hint">채널마다 <code>/invite @dougle</code> 로 봇을 초대해야 합니다. 비공개 채널도 같습니다.</p>
        <div className="actions"><button className="primary" disabled={busy}>설정 저장</button></div>
      </form>
      {note}
      <details open><summary>토큰 등록 안내 (터미널에서 직접 입력)</summary><TokenGuide commands={null} /></details>
    </>
  );
}

// Monitoring and the bot's Slack thread reads go through the Claude CLI's Slack connector. The page checks it
// when opened and asks to connect only when it is not connected.
function SlackConnectorNotice() {
  const [state, setState] = useState<string | null>(null);
  const check = async () => {
    try { setState((await api('/api/slack/connector')).state); } catch (_) { /* leave the notice as it is */ }
  };
  useEffect(() => { check(); }, []);
  return (
    <div id="slack-connector">{state && state !== 'ok' && state !== 'unknown' ? (
      <div className="notice warn">{`Claude CLI 의 Slack 연결(claude.ai Slack 커넥터)이 ${state === 'not_logged_in' ? '로그인되지 않았습니다' : '없습니다'}.`}<br />{'문의 채널 모니터링과, 봇이 답변할 때 Slack 스레드를 읽는 데 필요합니다.'}<br />{'Claude Code 에서 '}<code>/mcp</code> 로 Slack 을 연결한 뒤 <button type="button" className="mini" data-connector-recheck="" onClick={check}>재확인</button> 을 눌러 주세요.</div>
    ) : null}</div>
  );
}

// ---- saved Slack destinations for ask results (stored in the GUI home) ------
// Three kinds to pick from instead of raw ID rules: my own DM, someone else's DM, or a channel.
export const DEST_KINDS: Record<string, { label: string; type: string; self: boolean; target: string; name: string }> = {
  me: { label: '내 DM', type: 'user', self: true, target: '내 Slack 멤버 ID (U로 시작)', name: '' },
  user: { label: '다른 사람 DM', type: 'user', self: false, target: '그 사람의 Slack 멤버 ID (U로 시작)', name: '이름 (예: 김담당 DM)' },
  channel: { label: '채널', type: 'channel', self: false, target: '채널 링크 또는 채널 ID (C로 시작)', name: '이름 (예: #입고문의)' },
};
type DestLine = { name: string; target: string };

// Which lines of the add form name a DM or channel already in the list (or twice in the form). Only the picked
// kinds count, in the order the form shows them.
export function takenLines(list: Destination[], kinds: string[], lines: Record<string, DestLine[]>): Record<string, boolean[]> {
  const seen = new Set(list.map(d => `${d.type}:${d.target}`));
  const out: Record<string, boolean[]> = {};
  Object.keys(DEST_KINDS).forEach(k => {
    const type = DEST_KINDS[k].type;
    const shown = kinds.includes(k);
    out[k] = (lines[k] || []).map(line => {
      const id = destId(type, line.target);
      const dup = shown && !!id && seen.has(`${type}:${id}`);
      if (id && shown) seen.add(`${type}:${id}`);
      return dup;
    });
  });
  return out;
}

export function DestPanel({ initial }: { initial: DestinationsState }) {
  const [view, setView] = useState({ state: initial, note: null as ReactNode, seq: 0 });
  const draw = (state: DestinationsState, note: ReactNode = null) => setView(v => ({ state, note, seq: v.seq + 1 }));
  return <div className="panel" id="dest-panel"><DestContent key={view.seq} state={view.state} note={view.note} draw={draw} /></div>;
}

function DestContent({ state, note, draw }: { state: DestinationsState; note: ReactNode; draw: (state: DestinationsState, note?: ReactNode) => void }) {
  const list = state.destinations || [];
  const hasMe = list.some(d => d.self);
  const [kinds, setKinds] = useState<string[]>([hasMe ? 'channel' : 'me']);
  const [lines, setLines] = useState<Record<string, DestLine[]>>(() => Object.fromEntries(Object.keys(DEST_KINDS).map(k => [k, [{ name: '', target: '' }]])));
  const [renaming, setRenaming] = useState<string | null>(null);
  const [focusKind, setFocusKind] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const renameRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (renaming) renameRef.current?.focus(); }, [renaming]);
  useEffect(() => {
    if (!focusKind) return;
    const rows = formRef.current?.querySelector(`.dest-kind[data-kind="${focusKind}"] .dest-rows`);
    (rows?.lastElementChild?.querySelector('input') as HTMLInputElement | null)?.focus();
    setFocusKind(null);
  }, [focusKind]);

  const change = async (body: object) => {
    try { draw(await api('/api/slack/destinations', { body })); }
    catch (e) { draw(state, <ErrorBox err={e as Err} />); }
  };
  // Each picked kind opens its own row, so several destinations go in with one 추가.
  // A line naming a DM or channel already in the list (or twice in the form) is marked and blocks 추가.
  const taken = takenLines(list, kinds, lines);
  const anyTaken = Object.values(taken).some(t => t.some(Boolean));
  const setLine = (k: string, i: number, field: keyof DestLine, value: string) =>
    setLines(all => ({ ...all, [k]: all[k].map((l, j) => (j === i ? { ...l, [field]: value } : l)) }));

  const submit = async () => {
    const entries: object[] = [];
    const empty: string[] = [];
    for (const k of Object.keys(DEST_KINDS).filter(x => kinds.includes(x))) {
      const v = DEST_KINDS[k];
      // Blank extra lines are skipped; a kind with no ID at all is reported.
      const filled = lines[k].filter(l => l.target.trim());
      if (!filled.length) { empty.push(v.label); continue; }
      for (const l of filled) {
        const target = l.target.trim();
        const typed = v.name ? l.name.trim() : '내 DM';
        entries.push({ action: 'add', type: v.type, self: v.self, target,
          name: typed || (v.type === 'channel' ? `채널 ${target.split('/').pop()}` : `DM ${target}`) });
      }
    }
    if (empty.length) return draw(state, <ErrorBox err={new Error(`${empty.join(', ')}의 ID를 넣어 주세요.`)} />);
    // Added one by one; a failure stops there, and what went in before it stays in the list.
    let latest = state;
    for (const body of entries) {
      try { latest = await api('/api/slack/destinations', { body }); }
      catch (e) { return draw(latest, <ErrorBox err={e as Err} />); }
    }
    draw(latest, <div className="notice ok">{`보낼 곳 ${entries.length}개를 추가했습니다.`}</div>);
  };

  return (
    <>
      <h2 style={{ marginTop: 0 }}>Slack으로 보낼 곳</h2>
      <p className="hint" title="목록은 이 PC 의 ~/.dougle-gui/slack-destinations.json 에 저장합니다.">질문하기 답변 아래 "Slack으로 전송"을 누르면 여기서 고른 곳에 내 계정으로 보냅니다. 보낼 때는 내 Slack 연결(Claude 의 Slack 커넥터)을 씁니다.</p>
      {list.length ? <ListTable className="dest-list"><tbody>{list.map((d, i) => (
        <tr key={d.id} data-id={d.id}>
          <td className="num hint">{i + 1}</td>
          <td className="dest-name">{renaming === d.id ? (
            <form className="row" style={{ margin: 0 }} onSubmit={ev => { ev.preventDefault(); change({ action: 'rename', id: d.id, name: renameRef.current?.value }); }}><input type="text" name="name" ref={renameRef} defaultValue={d.name} maxLength={40} /><button className="mini primary">저장</button><button type="button" className="mini" data-cancel="" onClick={() => draw(state)}>취소</button></form>
          ) : <>{tok(d.name)}{state.default === d.id ? <>{' '}<span className="chip ok" title="전송 창에서 처음 골라져 있는 곳입니다.">기본</span></> : null}</>}</td>
          <td className="nowrap"><span className="chip">{destKind(d)}</span> <code className="hint">{d.target}</code></td>
          <td className="nowrap" style={{ textAlign: 'right' }}>{state.default === d.id ? '' : <><button type="button" className="mini" data-dest="default" onClick={() => change({ action: 'default', id: d.id })}>기본 지정</button>{' '}</>}<button type="button" className="icon-btn sm" data-dest="rename" title="이름 변경" aria-label="이름 변경" onClick={() => setRenaming(d.id)}><PencilIcon /></button> <button type="button" className="mini danger" data-dest="remove" onClick={() => {
            if (confirm(`보낼 곳 "${d.name}" 을 목록에서 삭제할까요? 이미 보낸 메시지는 그대로 남습니다.`)) change({ action: 'remove', id: d.id });
          }}>삭제</button></td></tr>
      ))}</tbody></ListTable> : null}
      <form id="dest-add" className="dest-add" ref={formRef} onSubmit={ev => { ev.preventDefault(); submit(); }}>
        <div className="row" style={{ margin: 0, gap: 6, flexWrap: 'wrap' }} aria-label="추가할 보낼 곳 종류">
          <span className="hint" style={{ marginRight: 4 }}>{list.length ? '추가하기 (여러 개 고를 수 있음)' : '보낼 곳을 추가해 주세요 (여러 개 고를 수 있음)'}</span>
          {Object.entries(DEST_KINDS).map(([k, v]) => {
            // My own DM is one destination; once saved it cannot be added again.
            const isTaken = k === 'me' && hasMe;
            return <label key={k} className={`pick seg${isTaken ? ' disabled' : ''}`} title={isTaken ? '이미 등록돼 있습니다.' : undefined}><input type="checkbox" name="kind" value={k} checked={kinds.includes(k)} disabled={isTaken}
              onChange={ev => setKinds(ev.target.checked ? [...kinds, k] : kinds.filter(x => x !== k))} />{` ${v.label}`}{isTaken ? <>{' '}<span className="hint">등록됨</span></> : null}</label>;
          })}
        </div>
        {Object.entries(DEST_KINDS).map(([k, v]) => (
          <div key={k} className="dest-kind" data-kind={k} hidden={!kinds.includes(k)}>
            <div className="dest-rows">{lines[k].map((l, i) => (
              // One input line of a kind; other people's DMs and channels can have several lines, added with "+ 더 추가".
              <div key={i} className="row dest-row" style={{ margin: '8px 0 0', flexWrap: 'wrap' }}><span className="chip">{v.label}</span>
                {v.name ? <input type="text" data-name="" placeholder={v.name} maxLength={40} autoComplete="off" style={{ flex: '1 1 160px', minWidth: 0 }} value={l.name} onChange={ev => setLine(k, i, 'name', ev.target.value)} /> : null}
                <input type="text" data-target="" placeholder={v.target} autoComplete="off" style={{ flex: '2 1 240px', minWidth: 0 }} value={l.target} onChange={ev => setLine(k, i, 'target', ev.target.value)} /><span className="chip warn" data-taken="" hidden={!taken[k][i]}>이미 등록됨</span></div>
            ))}</div>
            {v.self ? null : <button type="button" className="mini" data-more={k} style={{ marginTop: 6 }} onClick={() => { setLines(all => ({ ...all, [k]: [...all[k], { name: '', target: '' }] })); setFocusKind(k); }}>{`+ ${v.type === 'channel' ? '채널' : '사람'} 더 추가`}</button>}
            <p className="hint" style={{ margin: '4px 0 0' }}>{v.type === 'channel' ? '내 계정이 참여한 채널에만 보낼 수 있습니다. 채널 링크는 채널 이름 → "링크 복사"로 얻습니다.' : '멤버 ID는 Slack 프로필 → ⋮(더 보기) → "멤버 ID 복사"로 얻습니다.'}</p></div>
        ))}
        <div className="actions"><button className="primary" disabled={!kinds.length || anyTaken}>추가</button></div>
      </form>
      <div id="dest-note">{note}</div>
    </>
  );
}

export function PageBot() {
  const load = useLoad(() => Promise.all([api('/api/bot'), api<DestinationsState>('/api/slack/destinations')]));
  if (load.state === 'loading') return <><h1>Slack</h1><Loading /></>;
  if (load.state === 'error') return <><h1>Slack</h1><ErrorBox err={load.err} /></>;
  const [data, dests] = load.data;
  const schedules: Any[] = data.schedules || [];
  return (
    <>
      <h1 id="slack-page">Slack</h1><p className="sub">더글 Slack 봇을 시작·중지하고 점검합니다. 질문하기 결과를 보낼 Slack 대상도 여기서 관리합니다. 모든 동작은 이 PC의 <code>dougle-bot</code> 명령으로 실행합니다.</p>
      <BotPanel initial={data} />
      <SlackConnectorNotice />
      <div className="panel"><h2 style={{ marginTop: 0 }}>문의 채널 모니터링 (dougle-schedule)</h2>
        {schedules.length ? <ListTable><thead><tr><th className="num">#</th><th>ID</th><th data-card="main">채널</th><th data-card="state">상태</th><th>문의</th><th data-card="time">마지막 성공 확인</th></tr></thead><tbody>{schedules.map((s, i) => (
          <tr key={i}><td className="num hint">{i + 1}</td><td>{tok(s.id)}</td><td>{tok(s.channel)}</td><td>{tok(s.status)}</td><td>{Object.entries(s.inquiries as Record<string, number>).map(([k, v], j) => <Fragment key={k}>{j ? ' ' : ''}<span className={`chip ${k === 'awaiting_approval' ? 'warn' : ''}`}>{`${k} ${v}`}</span></Fragment>)}</td><td className="nowrap">{s.last_success}</td></tr>
        ))}</tbody></ListTable> : <p className="empty">등록된 모니터링이 없습니다.</p>}</div>
      <DestPanel initial={dests} />
    </>
  );
}

