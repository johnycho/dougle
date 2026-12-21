import { useEffect, useRef, useState } from 'react';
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
interface Target { installed?: string | null; update_available?: boolean; result?: string; reason?: string }
interface PluginState extends Target {
  restart_needed?: boolean; latest?: string | null; plan: string; targets?: Record<string, Target>; restarting?: boolean; instance?: string;
}

const version = (value?: string | null) => value && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(value) ? value : '';

function pluginInfo(st: PluginState) {
  const rows = Object.entries(st.targets ?? { Dougle: st });
  const versions = rows.map(([, row]) => version(row.installed)).filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const latest = version(st.latest);
  const protectedCopy = rows.some(([, row]) => row.result?.startsWith('보호됨'));
  const unknown = versions.length !== rows.length;
  const label = versions.length ? 'v' + versions[0] : protectedCopy ? '보호됨' : rows.length ? '버전 미확인' : '설치 안 됨';
  const warning = protectedCopy ? '출처나 파일을 확인할 수 없어 보호된 항목은 건너뜁니다.'
    : unknown ? '버전을 확인하지 못한 항목은 건너뜁니다.' : '';
  const current = !!latest && !!versions.length && !warning && versions.every(v => v === latest) && !st.update_available;
  return { label, warning, current, latest };
}

function report(st: PluginState, completed = false) {
  const { label, warning, current, latest } = pluginInfo(st);
  const failures: string[] = [];
  for (const [host, row] of Object.entries(st.targets ?? {})) {
    if (!row.result || row.result.startsWith('보호됨') || ['업데이트 완료', '최신', '유지'].includes(row.result)) continue;
    const name = host === 'Claude' || host === 'Codex' ? host : 'Dougle';
    const reason = row.reason === 'command' ? '업데이트 명령이 실패했습니다. CLI 실행 상태를 확인해 주세요.'
      : row.reason === 'timeout' ? '업데이트 명령의 제한 시간을 초과했습니다.'
      : row.reason === 'permission' ? '설치 폴더 또는 백업 폴더에 접근할 권한이 없습니다.'
      : row.reason === 'verification' ? '설치 파일과 공식 배포본의 일치 여부를 확인하지 못했습니다.'
      : row.result.startsWith('GUI 재시작 보류') ? 'GUI 재시작을 보류했습니다. 배포본을 확인해 주세요.'
      : '설치 파일을 갱신하지 못했습니다. 설치 폴더와 백업을 확인해 주세요.';
    failures.push(name + ' 업데이트 실패 · ' + reason);
  }
  let text = '';
  if (failures.length) text = failures.join('\n');
  else if (st.targets && !Object.keys(st.targets).length) return 'Dougle이 설치되어 있지 않습니다.';
  else if (!completed && st.update_available && latest) text = `Dougle ${label} → v${latest}`;
  else if (!completed && st.restart_needed && latest) text = `Dougle ${label}`;
  else if (warning) text = completed ? '업데이트 가능한 항목을 갱신했습니다.' : '';
  else if (!latest) return '최신 버전을 확인하지 못했습니다. gh 로그인과 네트워크를 확인해 주세요.';
  else if (!current) return `Dougle ${label} · 공식 배포 버전과 다릅니다.`;
  else return `Dougle ${label} · ${completed ? '업데이트를 완료했습니다.' : '최신 버전입니다.'}`;
  return [text, warning].filter(Boolean).join('\n');
}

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
  const [pluginCard, setPluginCard] = useState<PluginState | null>(null);
  const [pluginProgress, setPluginProgress] = useState<string | null>(null);
  const [overview, setOverview] = useState<string | null>(null);
  const [awsBusy, setAwsBusy] = useState(false);
  const [slackBusy, setSlackBusy] = useState(false);
  const [switching, setSwitching] = useState(false);
  const r = useRef({ busy: false, at: 0, awsPolling: false, slackPolling: false, pluginBusy: false, pluginRequest: 0, loaded: false,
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
    const request = ++r.pluginRequest;
    let st: PluginState;
    try { st = await api<PluginState>('/api/plugin'); }
    catch { st = { plan: '' }; }
    if (request === r.pluginRequest && !r.pluginBusy) setPluginCard(st);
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
  const model = cli?.model || '';
  const name = agent === 'claude' ? 'Claude' : AGENT_LABELS[agent];
  const displayModel = modelLabel(agent, model) || (agent === 'claude' ? '버전 선택' : '모델 선택');
  const settingsLabel = `Agent 설정, ${name} ${cliVersion}, Model ${displayModel}`;
  const agentDot = <i className={`dot ${agentTone}`} />;
  const agentCells = (
    <>
      <span className="agent-heading">
        <b>{name}</b> <span className="agent-version">{cliVersion}</span>
      </span>
      <span className="agent-model-row">
        <span>Model</span><span className="agent-model" title={modelLabel(agent, model) ? model : displayModel}>{displayModel}</span>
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
  const pluginAction = async () => {
    if (r.pluginBusy) return;
    r.pluginBusy = true;
    let reloading = false;
    setPluginProgress('확인 중');
    try {
      const now = await api<PluginState>('/api/plugin?fresh=1');
      setPluginCard(now);
      if (!version(now.latest) || (!now.update_available && !now.restart_needed)) return alert(report(now));
      const question = now.update_available ? '업데이트할까요? 필요하면 같은 주소에서 GUI를 다시 시작합니다.'
        : 'GUI를 다시 시작할까요?';
      if (!confirm(report(now) + '\n\n' + question)) return;
      setPluginProgress(now.update_available ? '업데이트 중' : '재시작 중');
      const after = await api<PluginState>('/api/plugin/update', { body: { plan: now.plan } });
      if (!after.restarting) return alert(report(after, true));
      setPluginProgress('재시작 중');
      const until = Date.now() + 60000;
      while (Date.now() < until) {
        await new Promise(resolve => setTimeout(resolve, 1500));
        const remaining = until - Date.now();
        if (remaining <= 0) break;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), remaining);
        try {
          const next = await api<PluginState>('/api/gui/instance', { signal: controller.signal });
          if (next.instance && next.instance !== after.instance) {
            alert(report(after, true) + '\nGUI를 다시 시작했습니다.');
            location.reload();
            reloading = true;
            return;
          }
        } catch { /* The listening socket is being replaced. */ }
        finally { clearTimeout(timeout); }
      }
      alert(report(after, true) + '\nGUI 재시작을 확인하지 못했습니다. 실행 상태를 확인해 주세요.');
    } catch (e) {
      const code = errorCode(e as Err);
      alert(['plugin_update_changed', 'plugin_update_runs_active', 'plugin_update_failed'].includes(code)
        ? message(code) : 'Dougle 업데이트 상태를 확인하지 못했습니다. GUI 연결을 확인해 주세요.');
    } finally {
      if (!reloading) {
        r.pluginBusy = false;
        setPluginProgress(null);
        pluginBadge();
      }
    }
  };
  const st = pluginCard;
  const info = st && pluginInfo(st);
  const action = st?.update_available || st?.restart_needed;
  const tone = !info ? 'checking' : info.current && !action ? 'ok' : 'warn';
  const pluginCells = (summary: boolean) => <>
    <span className="k">Dougle</span>
    <span className="v" role="status">{pluginProgress || info?.label || <CheckingText />}</span>
    {st && <button type="button" className={`mini status-action${action ? ' primary' : ''}`} id={summary ? 'plugin-summary-action' : 'plugin-action'}
      disabled={!!pluginProgress} aria-busy={!!pluginProgress} aria-label="업데이트" onClick={pluginAction}>
      {pluginProgress ? <RunningIcon /> : '업데이트'}
    </button>}
  </>;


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
        onClick={ev => { if (!(ev.target as Element).closest('.switcher, .switch-menu, .agent-table, #plugin-summary-action')) toggle(); }}>
        <div className="status-items" id="status-summary" role="button" tabIndex={0} aria-controls="status-panel" aria-expanded={open}
          title="계정·스킬·환경 상태 자세히 보기"
          onKeyDown={ev => { if (ev.target === ev.currentTarget && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); toggle(); } }}>
          {summary.map(([k, c, v]) => (
            <div key={k} className={`srow ${c}`} data-k={k} hidden={!c}><i className={`dot ${c}`}></i><span className="k">{k}</span>
              <span className="v">{c === 'checking' ? <CheckingText /> : v || ''}</span>{k === 'GitHub' ? ghSw : null}</div>
          ))}
        </div>
        <div className={`srow ${tone}`} data-k="Dougle"><i className={`dot ${tone}`} />{pluginCells(true)}</div>
        <div className={`srow agent-row ${agentTone}`} data-k="agent" title={cli?.path || undefined}>
          {agentDot}<span className="k">Agent</span>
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
          {who.aws_login ? <div className="aws-action">
            <span role="status">{awsBusy && '터미널에서 로그인 중…'}</span>
            <button className="mini status-action" id="aws-login" disabled={awsBusy} aria-busy={awsBusy}
              aria-label={aws ? '재로그인' : '로그인'} onClick={awsLogin}
              title={`터미널 창에서 ${who.aws_login} 를 실행합니다.\n비밀번호·MFA·역할 선택은 그 창에서 직접 합니다.\n로그인에 성공하면 창이 닫히고 이 화면으로 돌아옵니다.`}>
              {awsBusy ? <RunningIcon /> : aws ? '재로그인' : '로그인'}
            </button>
          </div> : null}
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
        <div className="foot-card" id="plugin"><div className="kv">{pluginCells(false)}</div></div>
        <div className="foot-card" id="env">
          <AgentSettings onUpdate={updateAgent} onOpenChange={setSettingsOpen} label={settingsLabel}>
            <span className="k">Agent</span>{agentDot}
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
