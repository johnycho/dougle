import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, errorCode, message, type Err } from '../lib/api';
import { AGENT_LABELS, AgentSettings, modelLabel, type Agent, type AgentStatus, type Preferences } from './AgentSettings';
import { CheckingText, RunningIcon } from './ui';

// ---- sidebar footer: approvals, accounts, plugin, environment -------------
interface Aws { account: string; role?: string; profile?: string; expires?: string }
interface Who {
  agent?: Agent;
  gh?: string | null; gh_accounts?: string[]; aws?: Aws | null; aws_login?: string; slack?: string;
}
interface Config { approvals?: boolean; auto_approve?: boolean; store: string; agent?: Agent; agent_status?: AgentStatus }
interface PluginState { installed?: string | null; latest?: string | null; update_available?: boolean; restart_needed?: boolean }

const CHEVRON = <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M5 6l3-3 3 3M5 10l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const SLACK_STATE: Record<string, [string, string]> = { setup: ['warn', '전송 설정 필요'], configured: ['ok', '전송 설정됨'], ok: ['ok', '연결됨'], not_logged_in: ['warn', '로그인 필요'], missing: ['warn', '연결 안 됨'] };
const SUMMARY_KEYS = ['GitHub', 'AWS', 'Slack', 'Dougle', 'Agent'];
const LOGIN_WAIT_MS = 11 * 60 * 1000;

// The GitHub account menu; one sits in the status panel and one in the summary's GitHub row.
function GhSwitch({ accounts, current, onPick, disabled }: { accounts: string[]; current?: string | null; onPick: (login: string) => void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    (menu.current?.querySelector('button:not(.on)') as HTMLElement || menu.current?.querySelector('button') as HTMLElement)?.focus();
    const outside = (ev: MouseEvent) => { if (!menu.current?.contains(ev.target as Node) && !button.current?.contains(ev.target as Node)) setOpen(false); };
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('click', outside);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('click', outside); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <>
      <button type="button" className="switcher" data-gh-switch="" aria-haspopup="menu" aria-expanded={open} title="GitHub 계정 전환" ref={button} disabled={disabled}
        onClick={() => setOpen(!open)}>
        {CHEVRON}</button>
      <div className="switch-menu" data-gh-menu="" role="menu" hidden={!open} ref={menu}><div className="menu-head">계정 전환</div>{accounts.map(a => (
        <button key={a} type="button" role="menuitem" data-login={a} className={a === current ? 'on' : undefined} aria-current={a === current ? 'true' : undefined}
          onClick={() => { setOpen(false); onPick(a); }}><span className="check">{a === current ? '✓' : ''}</span>{a}</button>
      ))}</div>
    </>
  );
}

// The status card shows right away with "확인 중…" rows and fills in when the server answers. It is checked again
// when the window comes back (a login done in a terminal shows up), at most every 15 seconds, and every minute.
export function StatusFoot() {
  const [phase, setPhase] = useState<'placeholder' | 'empty' | 'loaded'>('placeholder');
  const [data, setData] = useState<{ who: Who; cfg: Config; seq: number } | null>(null);
  const [open, setOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [auto, setAuto] = useState(false);
  const [awsLeft, setAwsLeft] = useState<number | null>(null);
  const [awsExpiry, setAwsExpiry] = useState<{ text: string; bad: boolean } | null>(null);
  // What the one-line summary shows of the plugin; kept across redraws of the card.
  const [plugin, setPlugin] = useState<{ installed: boolean; version?: string | null; update?: string | null; restart?: boolean }>({ installed: true });
  const [pluginCard, setPluginCard] = useState<PluginState | null>(null);
  const [pluginButton, setPluginButton] = useState<ReactNode>(null);
  const [pluginDisabled, setPluginDisabled] = useState(false);
  const [overview, setOverview] = useState<string | null>(null);
  const [awsBusy, setAwsBusy] = useState(false);
  const [slackBusy, setSlackBusy] = useState(false);
  const [switching, setSwitching] = useState(false);
  const r = useRef({ busy: false, at: 0, awsPolling: false, slackPolling: false, pluginBusy: false, pluginSeen: '', restarting: false, loaded: false,
    awsPoll: 0 as ReturnType<typeof setInterval> | 0, slackPoll: 0 as ReturnType<typeof setInterval> | 0 }).current;
  const panelRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const agentRevision = useRef(0);

  const slackRevision = useRef(0);
  useEffect(() => () => {
    slackRevision.current += 1;
    clearInterval(r.slackPoll);
    r.slackPolling = false;
    setSlackBusy(false);
  }, [data?.cfg.agent]);

  const updateAgent = (settings: Preferences) => {
    agentRevision.current += 1;
    if (data?.cfg.agent !== settings.agent) void pluginBadge();
    setData(d => d && { ...d, who: { ...d.who, agent: settings.agent, slack: settings.slack ?? (d.cfg.agent === settings.agent ? d.who.slack : undefined) }, cfg: { ...d.cfg, agent: settings.agent, agent_status: settings.agent_status } });
  };

  const pluginBadge = async () => {
    if (!r.loaded || r.pluginBusy) return;
    let st: PluginState;
    try { st = await api<PluginState>('/api/plugin'); } catch (_) { return; }
    setPlugin({ installed: !!st.installed, version: st.installed, update: st.update_available ? st.latest : null, restart: st.restart_needed });
    // The card is drawn again only when what it shows changed, so its button does not lose focus every minute.
    const seen = JSON.stringify([st.installed, st.latest, st.update_available, st.restart_needed]);
    if (seen === r.pluginSeen || r.pluginBusy) return;
    r.pluginSeen = seen;
    setPluginCard(st);
    setPluginButton(null);
    setPluginDisabled(false);
  };

  const envStatus = () => {
    api('/api/overview').then(o => setOverview(o.exists ? `주제 ${o.topics}개 · 소스 ${o.sources}개` : '아직 없음')).catch(() => {});
  };

  const whoami = async () => {
    setPhase(p => (p === 'empty' ? 'placeholder' : p));
    if (r.busy) return;
    r.busy = true;
    r.at = Date.now();
    const revision = agentRevision.current;
    let who: Who, cfg: Config;
    try { [who, cfg] = await Promise.all([api<Who>('/api/whoami'), api<Config>('/api/config')]); }
    catch (_) { r.busy = false; if (!r.loaded) setPhase('empty'); return; }
    if (who.agent && who.agent !== cfg.agent && agentRevision.current === revision) {
      // One retry if a different window changed agents between requests.
      try { who = await api<Who>('/api/whoami'); } catch (_) { who = { ...who, slack: undefined }; }
      if (who.agent !== cfg.agent) who = { ...who, slack: undefined };
    }
    r.busy = false;
    r.loaded = true;
    setData(d => ({
      who: d && agentRevision.current !== revision ? { ...who, agent: d.cfg.agent, slack: d.who.slack } : who,
      cfg: d && agentRevision.current !== revision
        ? { ...cfg, agent: d.cfg.agent, agent_status: d.cfg.agent_status }
        : cfg,
      seq: (d?.seq || 0) + 1,
    }));
    setPhase('loaded');
    setAuto(!!cfg.auto_approve);
    setAwsLeft(null);
    setAwsExpiry(null);
    // A login or connect window still being watched keeps its button locked through a refresh.
    setAwsBusy(r.awsPolling);
    setSlackBusy(r.slackPolling);
    setSwitching(false);
    setOverview(null);
    setPluginCard(null);
    r.pluginSeen = '';
    pluginBadge();
    envStatus();
  };

  // Refresh the account status on return to the window and every minute while visible, unless a menu inside it is
  // open (the redraw would close it) or an AWS login is being watched.
  const refreshWhoami = (force: boolean) => {
    if (document.hidden || r.awsPolling || r.busy) return;
    if (document.querySelector('#whoami .switch-menu:not([hidden])')) return;
    if (!force && Date.now() - r.at < 15000) return;
    whoami();
  };
  const refs = useRef({ whoami, refreshWhoami, pluginBadge });
  refs.current = { whoami, refreshWhoami, pluginBadge };
  useEffect(() => {
    refs.current.whoami();
    const onVisible = () => refs.current.refreshWhoami(false);
    const onFocus = () => refs.current.refreshWhoami(false);
    const minute = setInterval(() => refs.current.refreshWhoami(true), 60000);
    // The badge checks again every minute, so a released version shows up without a reload.
    const pluginMinute = setInterval(() => refs.current.pluginBadge(), 60000);
    const pluginVisible = () => { if (!document.hidden) refs.current.pluginBadge(); };
    document.addEventListener('visibilitychange', onVisible);
    document.addEventListener('visibilitychange', pluginVisible);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(minute); clearInterval(pluginMinute);
      document.removeEventListener('visibilitychange', onVisible);
      document.removeEventListener('visibilitychange', pluginVisible);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  // The AWS session's end, counted down every minute.
  const expires = data?.who.aws?.expires;
  useEffect(() => {
    if (!expires) return;
    const end = new Date(expires);
    if (isNaN(end.getTime())) { setAwsExpiry({ text: '', bad: false }); return; }
    const draw = () => {
      const left = Math.floor((end.getTime() - Date.now()) / 60000);
      const at = end.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
      setAwsLeft(left);
      setAwsExpiry({ bad: left <= 30, text: left <= 0 ? '세션 만료됨' : `${at} 만료(${left >= 60 ? `${Math.floor(left / 60)}시간 ` : ''}${left % 60}분 남음)` });
    };
    draw();
    const timer = setInterval(draw, 60000);
    return () => clearInterval(timer);
  }, [expires, data?.seq]);

  // The status panel closes on a click outside it or Escape.
  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (panel && getComputedStyle(panel).position === 'static') panel.scrollIntoView?.({ block: 'nearest' });
    const outside = (ev: MouseEvent) => {
      const t = ev.target as Node;
      if (t.isConnected && !panelRef.current?.contains(t) && !summaryRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('click', outside);
    return () => document.removeEventListener('click', outside);
  }, [open]);

  if (phase === 'empty') return <div id="whoami"></div>;
  if (phase === 'placeholder' && !data) {
    return (
      <div id="whoami"><div className="status-wrap"><div className="status-summary"><div className="status-items" id="status-items">
        {SUMMARY_KEYS.map(k => <div key={k} className="srow" data-k={k}><i className="dot"></i><span className="k">{k}</span><span className="v"><CheckingText /></span></div>)}
      </div></div></div></div>
    );
  }
  const { who, cfg } = data as { who: Who; cfg: Config };
  const aws = who.aws;
  const awsLabel = aws ? (aws.role ? `${aws.account} · ${aws.role}` : aws.account) : '로그인 안 됨';
  const accounts = who.gh_accounts || [];
  const agent = cfg.agent ?? 'claude';
  const cli = cfg.agent_status;
  const agentTone = !cli ? 'warn' : !cli.path ? 'bad' : cli.version ? 'ok' : 'warn';
  const cliVersion = !cli ? '알 수 없음' : !cli.path ? 'CLI 없음' : cli.version ? `v${cli.version}` : '알 수 없음';
  const model = cfg.agent_status?.model || 'CLI 기본 모델';
  const name = agent === 'claude' ? 'Claude' : AGENT_LABELS[agent];
  const displayModel = modelLabel(agent, model);
  const settingsLabel = `Agent 설정, ${name} ${cliVersion}, 모델 ${displayModel}`;
  const agentLabel = <><i className={`dot ${agentTone}`} /><span className="k">Agent</span></>;
  const agentCells = (
    <>
      <span className="agent-heading">
        <b>{name}</b> <span className="agent-version">{cliVersion}</span>
      </span>
      <span className="agent-model-row">
        <span>모델</span><span className="v agent-model" title={model}>{displayModel}</span>
      </span>
    </>
  );
  const slackState = who.slack ? SLACK_STATE[who.slack] || ['', ''] : null;

  const switchGh = async (to: string) => {
    if (to === who.gh) return;
    if (!confirm(`GitHub 계정을 ${who.gh || '(없음)'} → ${to} 로 전환할까요? 이후 가져오기·공유하기가 ${to} 계정으로 실행됩니다.`)) return;
    setSwitching(true);
    try { await api('/api/gh/switch', { body: { login: to } }); } catch (e) { alert(message(errorCode(e as Err))); }
    whoami();
  };
  const ghSw = accounts.length > 1 ? <GhSwitch accounts={accounts} current={who.gh} onPick={switchGh} disabled={switching} /> : null;

  // Collapsed rows: who or which version when fine, otherwise what needs attention.
  const awsRow: [string, string] = !aws ? ['warn', '로그인 안 됨']
    : awsLeft !== null && awsLeft <= 0 ? ['bad', '세션 만료됨']
    : awsLeft !== null && awsLeft <= 30 ? ['warn', `${awsLeft}분 남음`] : ['ok', aws.role || aws.account];
  const summary: [string, string, string][] = [
    ['GitHub', ...(who.gh ? ['ok', who.gh] : ['bad', '로그인 필요']) as [string, string]],
    ['AWS', ...awsRow],
    ['Slack', ...(SLACK_STATE[who.slack || ''] || ['', ''])],
    ['Dougle', ...(plugin.installed && !plugin.version ? ['checking', ''] : !plugin.installed ? ['bad', '설치 안 됨'] : plugin.update ? ['warn', `v${plugin.update} 업데이트 있음`]
      : plugin.restart ? ['warn', 'GUI 재시작 필요'] : ['ok', plugin.version === 'local' ? '로컬' : 'v' + plugin.version]) as [string, string]],
  ];
  const awsDot = awsLeft === null ? (aws ? 'ok' : 'warn') : awsLeft <= 0 ? 'bad' : awsLeft <= 30 ? 'warn' : 'ok';

  // The login runs in a terminal (password, MFA, role); watch the caller identity until it changes. The button is
  // locked before the request goes out, so a second press cannot send another; the server opens one window at a
  // time anyway and brings an open one to the front (another screen's press too).
  const awsLogin = async () => {
    if (r.awsPolling) return;
    r.awsPolling = true;
    setAwsBusy(true);
    try { await api('/api/aws/login', { body: {} }); } catch (e) {
      r.awsPolling = false;
      setAwsBusy(false);
      alert(message(errorCode(e as Err)));
      return;
    }
    const was = aws ? aws.account : '';
    const wasExpires = aws ? aws.expires || '' : '';
    const started = Date.now();
    clearInterval(r.awsPoll);
    r.awsPoll = setInterval(async () => {
      let now: Who, login: { login: string };
      try { [now, login] = await Promise.all([api<Who>('/api/whoami'), api('/api/aws/login')]); } catch (_) { return; }
      const account = now.aws ? now.aws.account : '';
      // A re-login to the same account only moves the session's expiry, which counts as done too.
      const renewed = now.aws && now.aws.expires && now.aws.expires !== wasExpires;
      if (login.login !== 'running' || (account && account !== was) || renewed || Date.now() - started > LOGIN_WAIT_MS) {
        if (login.login === 'kept') alert('AWS 로그인이 실패해 터미널 창을 열어 두었습니다. 창의 오류를 확인해 주세요. 다시 로그인하면 그 창에서 다시 실행합니다.');
        clearInterval(r.awsPoll);
        r.awsPolling = false;
        // Unlocked here too: the refresh below can fail or be skipped, which would leave the button locked.
        setAwsBusy(false);
        whoami();
      }
    }, 4000);
  };
  // The Slack connector signs in through the Claude CLI's own /mcp flow in a terminal window, which closes by itself
  // once it is connected (or when claude is quit, for a re-authentication); the row updates when the window is done.
  // Locked before the request, as the AWS login is.
  const slackConnect = async () => {
    if (agent !== 'claude' || r.slackPolling) return;
    const revision = slackRevision.current;
    r.slackPolling = true;
    setSlackBusy(true);
    try { await api('/api/slack/connect', { body: { connected: who.slack === 'ok' } }); } catch (e) {
      if (revision !== slackRevision.current) return;
      r.slackPolling = false;
      setSlackBusy(false);
      alert(message(errorCode(e as Err)));
      return;
    }
    if (revision !== slackRevision.current) return;
    const started = Date.now();
    clearInterval(r.slackPoll);
    r.slackPoll = setInterval(async () => {
      let state: { connect: string };
      try { state = await api('/api/slack/connect'); } catch (_) { return; }
      if (revision !== slackRevision.current) return;
      if (state.connect !== 'running' || Date.now() - started > LOGIN_WAIT_MS) {
        if (state.connect === 'error') alert('Slack 연결 창을 열거나 확인하지 못했습니다. 터미널에서 claude 를 실행한 뒤 /mcp 로 Slack 을 연결해 주세요.');
        clearInterval(r.slackPoll);
        r.slackPolling = false;
        setSlackBusy(false);
        whoami();
      }
    }, 3000);
  };

  // Plugin version with an always-present button: a click checks the marketplace again and updates when newer.
  // The GUI runs from the plugin's install folder, so an update restarts it there; the page waits for the new
  // server and reloads itself.
  const awaitRestart = (version?: string | null) => {
    r.restarting = true;
    setPluginButton(<><RunningIcon /> 재시작 중…</>);
    const started = Date.now();
    const poll = setInterval(async () => {
      let after: PluginState;
      try { after = await api<PluginState>('/api/plugin'); } catch (_) { return; }
      if ((!after.restart_needed && after.installed === version) || Date.now() - started > 60000) { clearInterval(poll); location.reload(); }
    }, 1500);
  };
  const pluginAction = async (st: PluginState) => {
    if (agent === 'codex') return alert(message('plugin_update_manual'));
    r.pluginBusy = true;
    setPluginDisabled(true);
    try {
      if (st.restart_needed && !st.update_available) {
        if (!confirm('GUI 를 새 버전으로 재시작할까요? 실행 중인 작업이 없을 때만 진행합니다.')) return;
        await api('/api/gui/restart', { body: {} });
        return awaitRestart(st.installed);
      }
      setPluginButton(<CheckingText />);
      const now = await api<PluginState>('/api/plugin?fresh=1');
      if (!now.update_available) {
        alert(now.latest ? `최신 버전(${now.installed})입니다.` : '최신 버전을 확인하지 못했습니다. gh 로그인과 네트워크를 확인해 주세요.');
        return;
      }
      if (!confirm(`dougle ${now.installed} → ${now.latest} 로 업데이트할까요? 스킬은 다음 작업부터 새 버전을 쓰고, GUI 는 바로 재시작합니다.`)) return;
      setPluginButton(<><RunningIcon /> 업데이트 중…</>);
      const after = await api<PluginState & { restarting?: boolean }>('/api/plugin/update', { body: {} });
      if (after.restarting) return awaitRestart(after.installed);
      alert(`dougle ${after.installed} 로 업데이트했습니다.`);
    } catch (e) { alert(message(errorCode(e as Err))); }
    finally {
      if (!r.restarting) { r.pluginBusy = false; r.pluginSeen = ''; setPluginButton(null); setPluginDisabled(false); pluginBadge(); }
    }
  };
  const st = pluginCard;
  const pluginLabel = agent === 'codex' ? '설치 안내' : st ? (st.update_available ? `v${st.latest} 업데이트` : st.restart_needed ? 'GUI 재시작' : '업데이트') : '';
  const pluginTip = agent === 'codex' ? message('plugin_update_manual') : st && st.restart_needed && !st.update_available
    ? `새 버전 ${st.installed} 이 설치돼 있습니다. GUI 를 재시작하면 화면에도 적용됩니다.`
    : '마켓플레이스의 최신 버전을 확인해 새 버전이 있으면 업데이트합니다.';

  const toggle = () => setOpen(!open);
  return (
    <div id="whoami">
      {cfg.approvals && agent === 'claude' ? (
        <div className="foot-card">
          <label className="switch-row" title={'켜면 스킬이 실행하는 명령(DB·인프라 조회, 공유하기의 GitHub 게시 등)을 확인 카드 없이 바로 실행합니다.\n켤 때 화면에 남아 있는 확인 카드도 모두 허용합니다.\nGUI 를 다시 실행하면 켜진 상태로 시작합니다.'}>
            <input type="checkbox" className="switch" id="auto-approve" checked={auto} onChange={async ev => {
              const on = ev.target.checked;
              setAuto(on);
              try { setAuto(!!(await api('/api/approvals/auto', { body: { on } })).auto_approve); }
              catch (_) { setAuto(!on); }
            }} />
            <span><b>승인 없이 실행</b><small id="auto-hint">{auto ? '명령을 확인 없이 실행' : '명령마다 승인 카드 표시'}</small></span>
          </label>
        </div>
      ) : null}
      <div className="status-wrap" onKeyDown={ev => {
        if (!open || ev.key !== 'Escape' || document.querySelector('#whoami .switch-menu:not([hidden])')) return;
        ev.stopPropagation();
        setOpen(false);
        summaryRef.current?.querySelector<HTMLElement>('#status-summary')?.focus();
      }}>
      <div className="status-summary" ref={summaryRef}
        onClick={ev => { if (!(ev.target as Element).closest('.switcher, .switch-menu, .agent-table')) toggle(); }}>
        <div className="status-items" id="status-summary" role="button" tabIndex={0} aria-controls="status-panel" aria-expanded={open}
          title="계정·스킬·환경 상태 자세히 보기"
          onKeyDown={ev => { if (ev.target === ev.currentTarget && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); toggle(); } }}>
          {summary.map(([k, c, v]) => (
            <div key={k} className={`srow ${c}`} data-k={k} hidden={!c}><i className={`dot ${c}`}></i><span className="k">{k}</span>
              <span className="v">{c === 'checking' ? <CheckingText /> : v || ''}</span>{k === 'GitHub' ? ghSw : null}</div>
          ))}
        </div>
        <div className={`srow agent-row ${agentTone}`} data-k="agent" title={cli?.path || undefined}>
          {agentLabel}
          <button type="button" className="agent-table" aria-label={settingsLabel} aria-controls="agent-settings"
            aria-expanded={open && settingsOpen} onClick={() => {
              const settings = panelRef.current?.querySelector<HTMLDetailsElement>('#agent-settings');
              if (settings) settings.open = !open || !settings.open;
              setOpen(true);
            }}>
            {agentCells}
          </button>
        </div>
      </div>
      <div className="status-panel" id="status-panel" hidden={!open} ref={panelRef}>
        <div className="foot-card">
          <div className="kv gh-row"><span className="k">GitHub</span><span className="v" title="GitHub CLI(gh) 로그인 계정. 가져오기·공유하기가 이 계정으로 저장소를 읽고 씁니다."><i className={`dot ${who.gh ? 'ok' : 'bad'}`}></i>{who.gh ? who.gh : '로그인 필요'}</span>
            {ghSw}
          </div>
        </div>
        <div className="foot-card">
          <div className="kv" title={`DB 조회·인프라 확인은 현재 AWS 자격증명으로 실행됩니다. 프로필: ${aws ? aws.profile ?? '' : ''}`}><span className="k">AWS</span><span className="v"><i className={`dot ${awsDot}`} id="aws-dot"></i>{awsLabel}</span></div>
          {aws && aws.expires ? <div className={`kv-sub${awsExpiry?.bad ? ' bad' : ''}`} id="aws-expiry" data-expires={aws.expires}>{awsExpiry?.text ?? ''}</div> : null}
          {who.aws_login ? <button className="mini end" id="aws-login" disabled={awsBusy} onClick={awsLogin}
            title={`터미널 창에서 ${who.aws_login} 를 실행합니다.\n비밀번호·MFA·역할 선택은 그 창에서 직접 합니다.\n로그인에 성공하면 창이 닫히고 이 화면으로 돌아옵니다.`}>{awsBusy ? <><RunningIcon /> 터미널에서 로그인 중…</> : aws ? '재로그인' : '로그인'}</button> : null}
        </div>
        {who.slack && who.slack !== 'unknown' && slackState ? (
          <div className="foot-card">
            <div className="kv" title="개인 계정으로 Slack 답변을 보내는 데 사용합니다."><span className="k">Slack</span><span className="v"><i className={`dot ${slackState[0]}`}></i>{slackState[1]}</span></div>
            {agent === 'codex' && who.slack === 'configured' ? <div className="kv-sub">전송할 때 브라우저 로그인을 확인합니다.</div>
              : agent === 'codex'
              ? <div className="kv-sub"><a href="#/slack">개인 전송 설정 안내</a></div>
              : <button className="mini end" id="slack-connect" disabled={slackBusy} onClick={slackConnect}
              title={'터미널 창에서 claude 를 실행합니다.\n그 창에서 /mcp → Slack 을 선택해 연결합니다.\n다른 Slack 계정으로 바꿀 때도 재연결을 누른 뒤 브라우저에서 다시 로그인합니다.'}>{slackBusy ? <><RunningIcon /> 터미널에서 연결 중…</> : who.slack === 'ok' ? '재연결' : '연결'}</button>}
          </div>
        ) : null}
        <div className="foot-card" id="plugin">{st ? (
          <div className="kv" title="Dougle 버전 (스킬과 GUI). 스킬은 다음 작업부터, GUI 는 재시작하면 새 버전이 적용됩니다. 새 버전은 1분마다 확인합니다."><span className="k">Dougle</span><span className="v">{st.installed ? st.installed === 'local' ? '로컬' : 'v' + st.installed : '설치 안 됨'}</span><button className={`mini${st.update_available || st.restart_needed ? ' primary' : ''}`} id="plugin-action" title={pluginTip} disabled={pluginDisabled} onClick={() => pluginAction(st)}>{pluginButton ?? pluginLabel}</button></div>
        ) : <div className="kv" title="Dougle 버전 (스킬과 GUI)"><span className="k">Dougle</span><span className="v"><CheckingText /></span></div>}</div>
        <div className="foot-card" id="env">
          <AgentSettings onUpdate={updateAgent} onOpenChange={setSettingsOpen} label={settingsLabel}>
            {agentLabel}
            <span className="agent-table" title={cli?.path || undefined}>{agentCells}</span>
          </AgentSettings>
        </div>
        <div className="foot-card">
          <div className="kv" title={cfg.store}><span className="k">저장소</span><span className="v" id="env-store">{cfg.store.replace(/^\/(Users|home)\/[^/]+/, '~')}</span></div>
          {overview !== null ? <div className="kv-sub">{overview}</div> : null}
        </div>
      </div>
      </div>
    </div>
  );
}
