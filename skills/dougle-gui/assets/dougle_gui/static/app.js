'use strict';

// ---- token & api ---------------------------------------------------------
const TOKEN_KEY = 'dougle-gui-token';
(function captureToken() {
  const match = location.hash.match(/token=([A-Za-z0-9_-]+)/);
  if (match) {
    try { sessionStorage.setItem(TOKEN_KEY, match[1]); } catch (_) { /* private mode */ }
    window.__dougleToken = match[1];
    history.replaceState(null, '', location.pathname + '#/');
  }
})();
function token() {
  if (window.__dougleToken) return window.__dougleToken;
  try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch (_) { return ''; }
}

const ERRORS = {
  invalid_token: '이 GUI 는 접속 토큰을 요구합니다. 터미널에 출력된 주소(#token=…)로 다시 열어 주세요.',
  json_required: '요청 형식이 올바르지 않습니다.',
  another_run_active: '다른 작업이 실행 중입니다. 끝난 뒤 다시 시도해 주세요.',
  claude_not_found: 'Claude CLI 를 찾지 못했습니다. dougle-gui 를 --claude-bin 옵션과 함께 실행해 주세요.',
  claude_start_failed: 'Claude CLI 를 시작하지 못했습니다.',
  empty_input: '내용을 입력해 주세요.',
  empty_repo: '저장소 주소를 입력해 주세요.',
  empty_scope: '공유할 지식 패키지를 입력해 주세요.',
  unsupported_repository: 'GitHub 저장소 주소(https://github.com/조직/저장소)를 입력해 주세요.',
  repository_not_accessible: '저장소를 찾을 수 없거나 접근 권한이 없습니다. 주소와 gh 로그인 계정(gh auth status)을 확인해 주세요.',
  gh_not_found: 'GitHub CLI(gh)를 찾지 못했습니다. gh 를 설치하고 로그인해 주세요.',
  gh_not_logged_in: 'gh 로그인이 필요합니다. 터미널에서 gh auth login 을 실행해 주세요.',
  gh_timeout: 'GitHub 응답이 늦어 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  gh_failed: 'GitHub 저장소를 읽지 못했습니다.',
  input_too_long: '입력이 너무 깁니다.',
  invalid_source: '실행 출처(source)는 60자 이하의 한 줄 문자열이어야 합니다.',
  preparation_not_finished: '게시 준비가 아직 끝나지 않았습니다.',
  already_confirmed: '이미 게시를 진행한 준비 결과입니다.',
  not_found: '찾을 수 없습니다.',
  gh_account_unknown: 'gh 에 로그인돼 있지 않은 계정입니다. 터미널에서 gh auth login 으로 먼저 추가해 주세요.',
  gh_switch_failed: 'GitHub 계정을 바꾸지 못했습니다.',
  gh_switch_runs_active: '실행 중인 작업이 끝난 뒤 계정을 바꿔 주세요. 작업 도중 계정이 바뀌면 두 계정이 섞입니다.',
  aws_cli_not_found: 'aws CLI 를 찾지 못했습니다. AWS CLI(또는 saml2aws)를 설치해 주세요.',
  slack_connect_unsupported_os: '터미널 창 열기는 macOS 에서만 됩니다. 터미널에서 claude 를 실행한 뒤 /mcp 로 Slack 을 연결해 주세요.',
  slack_connect_terminal_failed: '터미널을 열지 못했습니다. 처음이면 macOS 가 터미널 제어 권한을 묻습니다. 허용한 뒤 다시 누르거나, 터미널에서 claude 를 실행한 뒤 /mcp 로 Slack 을 연결해 주세요.',
  aws_login_unsupported_os: '터미널 창 자동 열기는 macOS 에서만 됩니다. 터미널에서 직접 로그인해 주세요.',
  plugin_update_runs_active: '실행 중인 작업이 끝난 뒤 업데이트해 주세요.',
  plugin_update_failed: '플러그인을 업데이트하지 못했습니다. 터미널에서 claude plugin update dougle@dougle-marketplace 를 실행해 보세요.',
  gui_restart_unavailable: '플러그인 설치 폴더에서 실행한 GUI 가 아니라 다시 시작하지 않았습니다. 터미널에서 GUI 를 다시 띄워 주세요.',
  gui_update_runs_active: '실행 중인 작업이 있어 GUI 를 다시 시작하지 않았습니다. 작업이 끝난 뒤 다시 눌러 주세요.',
  resume_not_allowed: '이어서 지시할 수 있는 작업이 아닙니다. 새로 실행해 주세요.',
  question_not_found: '이미 끝난 질문입니다.',
  question_already_answered: '이미 답한 질문입니다.',
  empty_selection: '정리할 소스나 지식 패키지를 하나 이상 골라 주세요.',
  invalid_selection: '고른 대상의 형식이 올바르지 않습니다. 화면을 새로고침해 주세요.',
  invalid_action: '정리 방식이 올바르지 않습니다.',
  too_many_targets: '한 번에 100개까지 정리할 수 있습니다. 나눠서 실행해 주세요.',
  unknown_source: '고른 소스를 찾지 못했습니다. 이미 지워졌을 수 있으니 화면을 새로고침해 주세요.',
  unknown_package: '고른 지식 패키지를 찾지 못했습니다. 이미 정리됐을 수 있으니 화면을 새로고침해 주세요.',
  compose_failed: 'Slack 답변 정리에 실패했습니다. 작업 기록에서 원인을 볼 수 있습니다.',
  invalid_thread_link: 'Slack 메시지 링크가 아닙니다. 스레드의 메시지에서 "링크 복사"로 얻은 주소를 넣어 주세요.',
  send_failed: '보내지 못했습니다. 작업 기록에서 원인을 볼 수 있습니다. Slack 연결이 끊겼다면 좌하단에서 다시 연결해 주세요.',
  send_target_required: '보낼 곳을 고르거나 스레드 링크를 넣어 주세요.',
  compose_not_available: '끝난 질문하기 답변만 Slack 답변으로 정리할 수 있습니다.',
  package_already_removed: '이미 정리한 지식 패키지입니다. 화면을 새로고침해 주세요.',
  preparation_stale: '게시 준비 뒤에 연결하기·가져오기·정리하기가 끝나 비교 결과가 달라졌을 수 있습니다. "다시 준비"로 새로 비교해 주세요.',
  body_too_large: '보낼 내용이 너무 깁니다. 줄여서 다시 시도해 주세요.',
  // Slack bot and sending
  bot_not_installed: 'dougle-bot 을 찾지 못했습니다. Claude Code 에서 /dougle:dougle-bot 으로 실행 환경을 준비해 주세요.',
  bot_timeout: 'dougle-bot 이 제한 시간 안에 답하지 않았습니다. 잠시 뒤 상태를 다시 확인해 주세요.',
  bot_failed: 'dougle-bot 명령을 완료하지 못했습니다. 상태를 다시 확인해 주세요.',
  invalid_bot_output: 'dougle-bot 의 응답을 읽지 못했습니다. 봇 실행 환경 버전을 확인해 주세요.',
  bot_busy: '다른 봇 작업이 진행 중입니다. 끝난 뒤 다시 눌러 주세요.',
  bot_still_stopping: '봇이 아직 멈추는 중입니다. 잠시 뒤 다시 시도해 주세요.',
  status_timeout: '상태 확인이 제한 시간을 넘겼습니다.',
  setup_required: '봇 설정이 아직 없습니다. 처음 설정부터 진행해 주세요.',
  already_configured_use_channel_add: '이미 설정돼 있습니다. 채널은 "채널 추가"로 넣어 주세요.',
  invalid_config: '봇 설정 파일을 읽지 못했습니다. Claude Code 의 /dougle:dougle-bot 에서 확인해 주세요.',
  config_edit_unsupported: '설정 파일 형식이 예상과 달라 자동으로 바꾸지 않았습니다. config.toml 의 [slack] require_approval 을 직접 확인해 주세요.',
  stop_before_channel_change: '채널을 바꾸려면 먼저 봇을 중지해야 합니다.',
  stop_before_config_change: '답변 방식을 바꾸려면 먼저 봇을 중지해야 합니다.',
  invalid_reply_mode: '답변 방식 값이 올바르지 않습니다.',
  invalid_approver: '내부 확인 담당자는 U 로 시작하는 Slack 사용자 ID 여야 합니다.',
  invalid_channel: '채널은 C/G 로 시작하는 채널 ID 나 https://….slack.com/archives/… 채널 URL 이어야 합니다.',
  duplicate_channel: '같은 채널이 두 번 들어 있습니다.',
  invalid_claude_command: 'Claude 명령은 claude-work 같은 이름이나 절대 경로여야 합니다.',
  invalid_user: '사용자 DM 은 U 또는 W 로 시작하는 Slack 사용자 ID 여야 합니다.',
  invalid_destination_name: '이름은 1~40자 한 줄로 적어 주세요.',
  invalid_destination_type: '종류는 사용자 DM 또는 채널이어야 합니다.',
  duplicate_destination_name: '같은 이름의 보낼 곳이 이미 있습니다.',
  duplicate_destination: '같은 대상이 이미 목록에 있습니다.',
  too_many_destinations: '보낼 곳은 50개까지 저장할 수 있습니다.',
  unknown_destination: '보낼 곳을 찾지 못했습니다. 목록에서 다시 골라 주세요.',
  unsafe_settings_file: 'GUI 설정 파일이 안전하지 않아 읽지 않았습니다(심볼릭 링크 또는 다른 사용자 소유).',
  invalid_settings_file: 'GUI 설정 파일(slack-destinations.json)을 읽지 못했습니다.',
  send_not_available: '끝난 질문하기 결과만 보낼 수 있습니다.',
  send_in_progress: '이 답변을 보내는 중입니다. 끝날 때까지 기다려 주세요.',
  already_sent: '이미 이 대상에 보냈습니다. 다시 보내려면 "그래도 다시 보내기"를 선택해 주세요.',
  delivery_uncertain: 'Slack 에 올라갔는지 확인하지 못했습니다. 중복 게시를 막기 위해 자동으로 다시 보내지 않습니다. Slack 에서 확인한 뒤 필요하면 "다시 보내기"로 보내 주세요.',
  delivery_id_conflict: '이전 시도에서 일부가 이미 게시됐습니다. 같은 내용으로 다시 보내면 남은 부분만 이어서 보냅니다. 고친 내용으로 보내려면 "다시 보내기"를 선택해 주세요.',
  empty_message: '보낼 내용이 비어 있습니다.',
  invalid_text: '보낼 내용에 쓸 수 없는 문자가 있습니다.',
  message_too_long: '내용이 너무 깁니다(약 28,000자까지, 8개 메시지로 나눠 보냄). 줄여서 다시 시도해 주세요.',
  slack_tokens_required: '키체인에 봇 토큰이 없습니다. Slack 화면의 "토큰 등록 안내"대로 터미널에서 등록해 주세요.',
  not_in_channel: '봇이 이 채널에 없습니다. 그 채널에서 /invite @dougle 을 실행한 뒤 다시 보내 주세요.',
  channel_not_found: '채널을 찾지 못했습니다. 비공개 채널이면 먼저 /invite @dougle 로 봇을 초대해 주세요.',
  is_archived: '보관된 채널이라 보낼 수 없습니다.',
  missing_scope: 'Slack 앱에 필요한 권한이 없습니다. 앱 설정의 OAuth & Permissions 에서 권한을 추가하고 워크스페이스에 다시 설치해 주세요.',
  user_not_found: 'Slack 사용자를 찾지 못했습니다. 사용자 ID 를 확인해 주세요.',
  cannot_dm_bot: '봇 계정에는 DM 을 보낼 수 없습니다.',
  invalid_auth: '봇 토큰이 유효하지 않습니다. 터미널에서 토큰을 다시 등록해 주세요.',
  token_revoked: '봇 토큰이 취소됐습니다. 앱을 다시 설치하고 터미널에서 토큰을 다시 등록해 주세요.',
  ratelimited: 'Slack 요청 한도에 걸렸습니다. 잠시 뒤 다시 보내 주세요. 이미 올라간 부분은 다시 보내지 않습니다.',
  slack_connection_failed: 'Slack 에 연결하지 못했습니다. 네트워크를 확인해 주세요.',
  slack_failed: 'Slack 이 요청을 처리하지 못했습니다.',
  keychain_access_failed: '키체인을 읽지 못했습니다. 터미널에서 키체인 등록과 접근 권한을 확인해 주세요.',
  wrong_token_type: '키체인의 토큰 종류가 다릅니다(봇은 xoxb-, 앱은 xapp-). 터미널에서 다시 등록해 주세요.',
  macos_keychain_required: 'macOS 키체인이 필요합니다.',
  unknown_command: '이 dougle-bot 버전에는 없는 명령입니다. 새 실행 환경을 준비해 주세요.',
};
function message(code) { return ERRORS[code] || `요청을 처리하지 못했습니다 (${code}).`; }

async function api(path, options = {}) {
  const init = { headers: {} };
  if (token()) init.headers['X-Dougle-Token'] = token();
  if (options.body !== undefined) {
    init.method = 'POST';
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  } else if (options.method) {
    init.method = options.method;
  }
  const response = await fetch(path, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(data.error || String(response.status));
    if (typeof data.needed === 'string') err.needed = data.needed;
    throw err;
  }
  return data;
}

// ---- tiny DOM helpers ----------------------------------------------------
const view = document.getElementById('view');
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function h(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }

// A connector (MCP) the run reached for while the Claude CLI could not use it: how to connect it, then continue.
function connectorNotice(event) {
  const name = String(event.name || '').replace(/^claude\.ai\s+/, '');
  const why = event.status === 'needs-auth' || /auth/.test(event.status || '') ? '로그인이 필요합니다' : '연결되어 있지 않습니다';
  return h(`<div class="notice warn">이 작업에 <strong>${esc(name)}</strong> 연결이 필요한데 ${why}. Claude Code 에서 <code>/mcp</code> 로 ${esc(name)} 을 연결한 뒤, 아래 "이어서 지시하기"로 다시 요청해 주세요.${name === 'Slack' ? ' 좌하단 상태의 Slack 줄에서도 연결할 수 있습니다.' : ''}</div>`);
}
function setView(html) { view.innerHTML = html; view.focus({ preventScroll: true }); }
// Each top-level list table goes into its own box that scrolls sideways when the table is wider than the page.
// Tables nested in another table's row scroll with that table.
function wrapTables(root) {
  root.querySelectorAll('table.list').forEach(table => {
    if (table.parentElement.classList.contains('table-scroll') || table.parentElement.closest('table')) return;
    const box = document.createElement('div');
    box.className = 'table-scroll';
    table.replaceWith(box);
    box.append(table);
  });
}
// Table cells wrap only between words. A short word joined by - / . : (package name, commit, date) would
// otherwise break after its hyphen or slash, so it is kept whole; a longer one (repo path) may break there,
// and one longer than 30 characters (URL) anywhere, instead of widening the table. Each cell is done once.
function keepTokens(root) {
  root.querySelectorAll('table td:not([data-tokens]), table th:not([data-tokens])').forEach(cell => {
    cell.dataset.tokens = '';
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let n; (n = walker.nextNode());) if (/\S{31,}|\S[-/.:]\S/.test(n.data) && !n.parentElement.closest('.nowrap, .long')) nodes.push(n);
    nodes.forEach(n => {
      const parts = n.data.split(/(\s+)/).map(word => {
        const cls = word.length > 30 ? 'long' : word.length <= 20 && /\S[-/.:]\S/.test(word) ? 'nowrap' : '';
        if (!cls) return document.createTextNode(word);
        const span = document.createElement('span');
        span.className = cls;
        span.textContent = word;
        return span;
      });
      n.replaceWith(...parts);
    });
  });
}
new MutationObserver(() => { wrapTables(view); keepTokens(view); }).observe(view, { childList: true, subtree: true });
function errorBox(err) { return `<div class="notice bad">${esc(message(err.message || err))}</div>`; }

// Labels and plain-language meanings shared by chips (tooltips) and the legend.
const FRESH = {
  current_at_observation: ['확인됨', 'ok', '원본을 읽고 정리한 시점에 맞았던 내용입니다. 그 뒤 원본이 바뀌었을 수 있어 실시간 정답을 보장하지는 않습니다.'],
  needs_recheck: ['재확인 필요', 'warn', '팀 지식에서 가져왔거나 원본이 바뀐 것으로 보여, 이 PC에서 원본을 다시 확인해야 하는 내용입니다. 관련 질문을 하면 그때 확인합니다.'],
  unavailable: ['원본 접근 불가', 'bad', '원본을 읽을 수 없어 현재 근거로 쓰지 않는 내용입니다. 기록은 남겨 둡니다.'],
  superseded: ['대체됨', '', '정정이나 새로 확인한 내용으로 대체된 이전 내용입니다. 이력으로만 남습니다.'],
  unknown: ['상태 기록 없음', '', '노트에 확인 상태가 적혀 있지 않습니다.'],
};
const PROVENANCE = {
  observed: ['원본 확인', 'ok', '코드, 문서, DB 등 원본을 직접 읽고 확인한 내용입니다.'],
  reported: ['전달받음', 'warn', '사람이 알려 준 내용입니다. 대화, Slack 메시지, 사용자 정정처럼 원본 동작으로 직접 확인하지 않은 진술입니다.'],
  inferred: ['추론', '', '여러 단서를 근거로 해석한 내용입니다. 원본에 그대로 적혀 있지는 않습니다.'],
  unknown: ['근거 종류 없음', '', '노트에 근거 종류가 적혀 있지 않습니다.'],
};
const STATE = {
  read: ['읽음', 'ok', '요청한 범위를 모두 읽었습니다.'],
  partial: ['일부 읽음', 'warn', '요청한 범위 중 일부만 읽었습니다. 읽지 않은 부분은 소스 상세에 적혀 있습니다.'],
  pending_access: ['접근 대기', 'bad', '등록은 했지만 로그인, 권한, 연결 도구가 없어 아직 읽지 못했습니다.'],
  unavailable: ['접근 불가', 'bad', '원본이 삭제됐거나 더 이상 읽을 수 없습니다.'],
  disconnected: ['연결 해제', '', '사용자가 연결을 끊었습니다. 이 소스에 기댄 내용은 현재 근거로 쓰지 않습니다.'],
};
const MARKS = {
  conflict: ['충돌, 미해결', 'bad', '내용에 서로 다른 근거나 미해결 질문이 있다는 표시가 적혀 있습니다. 본문에서 무엇이 충돌하는지 확인해 주세요. 글자로 찾아 표시하므로 이미 해결된 충돌도 걸릴 수 있습니다.'],
  local: ['내 PC에서 연결', 'ok', '이 PC에서 원본을 직접 연결해 만든 노트입니다. 공유하기로 올리기 전에는 내 PC에만 있습니다.'],
  imported: ['팀 지식에서 가져옴', 'accent', '팀 지식 저장소에서 가져온 노트입니다. 원래 작성자가 확인한 시각과 근거를 그대로 보존합니다.'],
};
function chip([label, cls, tip], suffix = '') {
  return `<span class="chip ${cls}" title="${esc(tip)}">${esc(label)}${suffix}</span>`;
}
function freshChip(value, count) {
  return chip(FRESH[value] || [value, '', ''], count !== undefined ? ' ' + count : '');
}
function provenanceChip(value) {
  const kinds = String(value || 'unknown').split(/\s*\/\s*/);
  return kinds.map(k => chip(PROVENANCE[k] || [k, '', ''])).join('');
}
function stateChip(value) { return chip(STATE[value] || [value, '', '']); }
function legendRows(table) {
  return Object.values(table).map(([label, cls, tip]) => `<tr><td>${chip([label, cls, tip])}</td><td>${esc(tip)}</td></tr>`).join('');
}
function legend(kind) {
  const parts = kind === 'source'
    ? [['소스 상태', STATE], ['출처', { local: MARKS.local, imported: MARKS.imported }]]
    : [['확인 상태', FRESH], ['근거 종류', PROVENANCE], ['출처', { local: MARKS.local, imported: MARKS.imported }], ['표시', { conflict: MARKS.conflict }]];
  const intro = kind === 'source'
    ? '소스는 지식의 근거가 되는 원본(코드 저장소, 문서, DB, Slack 채널 등)의 기록입니다. 상태는 그 원본을 얼마나 읽었는지를 뜻합니다.'
    : '토픽은 업무 개념별 노트이고, claim 은 토픽 안의 개별 사실입니다. claim 마다 확인 상태와 근거 종류가 붙고, 토픽 카드의 숫자는 그 토픽에 속한 claim 수입니다.';
  return `<details class="legend panel"><summary>상태 안내</summary><p class="hint">${intro}</p>
    ${parts.map(([title, table]) => `<h3>${title}</h3><table class="list">${legendRows(table)}</table>`).join('')}</details>`;
}

// ---- markdown (safe subset) ---------------------------------------------
function linkTarget(href) {
  if (/^https?:\/\//i.test(href)) return { href, external: true };
  const clean = href.split('#')[0];
  let m = clean.match(/(?:^|\/)sources\/([A-Za-z0-9._-]+)\.md$/);
  if (m) return { href: `#/source/${encodeURIComponent(m[1])}` };
  m = clean.match(/(?:^|\/)(?:knowledge|topics)\/([A-Za-z0-9._-]+)\.md$/) || clean.match(/^([A-Za-z0-9._-]+)\.md$/);
  if (m) return { href: `#/topic/${encodeURIComponent(m[1])}` };
  return null;
}
function inline(text) {
  const codes = [];
  let out = esc(text).replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (all, label, href) => {
    const target = linkTarget(href.replace(/&amp;/g, '&'));
    if (!target) return label;
    return target.external
      ? `<a href="${esc(target.href)}" target="_blank" rel="noopener noreferrer">${label}</a>`
      : `<a href="${target.href}">${label}</a>`;
  });
  out = out.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (all, pre, url) => `${pre}<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
}
function markdown(src) {
  const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const body = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i++;
      out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) { const n = Math.min(heading[1].length + 1, 4); out.push(`<h${n}>${inline(heading[2])}</h${n}>`); i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
      const cells = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const body = rows.filter(r => !/^\s*\|[\s:|-]+\|\s*$/.test(r));
      const [head, ...rest] = body;
      out.push('<table><thead><tr>' + cells(head).map(c => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' +
        rest.map(r => '<tr>' + cells(r).map(c => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>');
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      // A change between numbered and bulleted items starts a new list, as Slack shows it.
      while (i < lines.length && (ordered ? /^\s*\d+\.\s+/ : /^\s*[-*]\s+/).test(lines[i])) {
        let item = lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, '');
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s+/.test(lines[i])) item += ' ' + lines[i++].trim();
        items.push(`<li>${inline(item)}</li>`);
      }
      out.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote>${inline(quote.join(' '))}</blockquote>`);
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|\s*\||\s*([-*]|\d+\.)\s|>)/.test(lines[i])) para.push(lines[i++]);
    if (!para.length) para.push(lines[i++]);
    out.push(`<p>${para.map(inline).join('<br>')}</p>`);
  }
  return `<div class="md">${out.join('')}</div>`;
}

// ---- run rendering (shared by ask / connect / publish / runs) ------------
const KIND_LABEL = { ask: '질문', connect: '연결', fetch: '가져오기', publish: '공유', remove: '정리' };
// Every state shown on the page (run list, run head, progress line, sidebar, tab title) takes its emoji and words
// from here: `waiting` is an open approval, `asking` an open question from the skill, `unpublished` a publish
// preparation not confirmed yet, and `step` a finished run that a later step of the same job continued.
const STATUS_LABEL = { running: '실행 중', waiting: '승인 대기', asking: '답변 대기', done: '완료', failed: '실패',
  cancelled: '취소됨', interrupted: '중단됨(GUI 재시작)', unpublished: '게시 전', step: '이 단계 완료' };
const STATUS_ICON = { running: '⏳', waiting: '✋', asking: '💬', done: '✅', failed: '❌', cancelled: '⏹️',
  interrupted: '⚠️', unpublished: '📝', step: '☑️' };
const statusText = key => STATUS_ICON[key] ? `${STATUS_ICON[key]} ${STATUS_LABEL[key]}` : STATUS_LABEL[key] || key;
// The running hourglass turns over while a run works; redrawing its element restarts the turn, so callers keep it.
const runningIcon = () => `<span class="spin" aria-hidden="true">${STATUS_ICON.running}</span>`;
const runningText = () => `${runningIcon()} ${esc(STATUS_LABEL.running)}`;
// A sidebar value still being read: the same turning hourglass, so a slow check does not look stuck.
const checkingText = () => `${runningIcon()} 확인 중…`;
let activeSources = [];
function closeStreams() { activeSources.forEach(s => s.close()); activeSources = []; }
const PHASE_LABEL = { prepare: ' 준비', confirm: ' 게시', compose: ' Slack 답변 정리', send: ' Slack 보내기' };
// The first run of a run's job; a server from before jobs had roots answers without one.
const rootOf = r => r.root || r.id;
// A run an automation started (server `source`, e.g. a Slack relay) rather than a person in this GUI.
const sourceChip = r => r.source ? ` <span class="chip accent" title="${esc(r.source)}">🤖 자동화</span>` : '';
const waitingChip = () => ` <span class="chip warn">${statusText('waiting')}</span>`;
const askingChip = () => ` <span class="chip warn">${statusText('asking')}</span>`;
const unpublishedChip = () => `<span class="chip warn" title="준비 결과를 확인하고 게시해야 팀 저장소에 올라갑니다.">${statusText('unpublished')}</span>`;
// A run's state as the run list shows it; `step` marks a finished run that a later step of the same job continued.
function runStateHtml(status, pending, step, asking) {
  if (!status) return '';
  if (status === 'running') return runningText() + (pending ? waitingChip() : '') + (asking ? askingChip() : '');
  return esc(statusText(step && status === 'done' ? 'step' : status));
}
// The state of a whole job from its last run: a finished publish preparation still waits for the confirmation.
function jobStateHtml(last) {
  if (last.phase === 'prepare' && last.status === 'done') return `${unpublishedChip()} 준비 완료`;
  return runStateHtml(last.status, last.pending, false, last.asking);
}

// The box keeps its status, phase, open approvals and open questions in data-status / data-phase / data-pending /
// data-asking; `onState` draws the state line from them instead when the box is part of a job with several steps.
function renderRun(container, runId, { onFinish, onState, showPrompt = true } = {}) {
  const box = h(`<div class="run"><div class="head"><div class="title"></div><div class="row"><span class="state"></span><button class="danger cancel" hidden>취소</button></div></div>
    <div class="progress"></div>
    <details class="log" open><summary>진행 과정</summary><div class="steps"></div></details><div class="connectors"></div><div class="approvals"></div><div class="questions"></div><div class="denials"></div><div class="answer"></div><div class="slack-send"></div></div>`);
  container.appendChild(box);
  const steps = box.querySelector('.steps');
  const answer = box.querySelector('.answer');
  const state = box.querySelector('.state');
  const cancel = box.querySelector('.cancel');
  const approvals = box.querySelector('.approvals');
  const questions = box.querySelector('.questions');
  const cards = {};
  const asked = {};
  const report = () => {
    box.dataset.status = timing.status;
    box.dataset.pending = Object.keys(cards).length;
    box.dataset.asking = Object.keys(asked).length;
    if (onState) onState(); else state.innerHTML = runStateHtml(timing.status, Object.keys(cards).length, false, Object.keys(asked).length);
  };
  // A question from the skill (the ask_user tool): one button per choice and a free-text answer. The skill waits for it.
  function questionCard(event) {
    const card = h(`<div class="approval question"><div><strong>${STATUS_ICON.asking} 확인이 필요합니다.</strong> 고르거나 직접 입력하면 이어서 진행합니다. 10분 동안 답하지 않으면 추측하지 않고 멈춘 뒤 보고합니다.</div>
      ${markdown(event.question)}
      ${(event.choices || []).length ? `<div class="row actions">${event.choices.map((c, i) => `<button type="button" data-choice="${i}">${esc(c)}</button>`).join('')}</div>` : ''}
      <form class="row answer-form"><input type="text" name="answer" placeholder="직접 입력" autocomplete="off"><button class="primary">보내기</button></form></div>`);
    const controls = () => card.querySelectorAll('button, input');
    const send = async text => {
      if (!text.trim()) return;
      controls().forEach(c => { c.disabled = true; });
      try { await api(`/api/runs/${runId}/questions/${event.id}`, { body: { answer: text } }); }
      catch (e) { card.insertAdjacentHTML('beforeend', errorBox(e)); controls().forEach(c => { c.disabled = false; }); }
    };
    card.querySelectorAll('[data-choice]').forEach(button => button.addEventListener('click', () => send(event.choices[Number(button.dataset.choice)])));
    const form = card.querySelector('form');
    form.addEventListener('submit', ev => { ev.preventDefault(); send(form.answer.value); });
    card.dataset.question = event.question;
    questions.appendChild(card);
    asked[event.id] = card;
  }
  // An answered (or unanswered) question is replaced by one line in the step log.
  function questionDone(event) {
    const card = asked[event.id];
    const question = card ? card.dataset.question : '';
    if (card) card.remove();
    delete asked[event.id];
    const result = event.answer != null ? `답: ${event.answer}`
      : event.reason === 'timeout' ? '답하지 않음 (10분 동안 응답 없음)' : '답하지 않음 (작업 종료)';
    steps.appendChild(h(`<div class="${event.answer != null ? '' : 'skip'}" title="${esc(question)}">- 질문: ${esc(question)} → ${esc(result)}</div>`));
    steps.scrollTop = steps.scrollHeight;
  }
  function approvalCard(event) {
    const card = h(`<div class="approval"><div><strong>권한이 필요한 작업입니다.</strong> 허용하면 이어서 진행하고, 거부하면 이 명령은 건너뜁니다.</div>
      <div class="row" style="margin:6px 0"><code>${esc(event.tool)}</code></div><pre>${esc(event.detail)}</pre>
      <div class="row actions"><button class="primary" data-d="allow">허용</button><button data-d="allow_always">같은 요청은 계속 허용</button><button class="danger" data-d="deny">거부</button></div></div>`);
    card.querySelectorAll('[data-d]').forEach(button => button.addEventListener('click', async () => {
      card.querySelectorAll('[data-d]').forEach(b => { b.disabled = true; });
      try { await api(`/api/runs/${runId}/approvals/${event.id}`, { body: { decision: button.dataset.d } }); }
      catch (e) { card.insertAdjacentHTML('beforeend', errorBox(e)); card.querySelectorAll('[data-d]').forEach(b => { b.disabled = false; }); }
    }));
    card.dataset.tool = event.tool;
    card.dataset.detail = event.detail;
    approvals.appendChild(card);
    cards[event.id] = card;
  }
  // A decided card is replaced by one line in the step log.
  function approvalDone(event) {
    const card = cards[event.id];
    const tool = card ? card.dataset.tool : '';
    const detail = card ? card.dataset.detail : '';
    if (card) card.remove();
    delete cards[event.id];
    const result = event.reason === 'timeout' ? '거부 (10분 동안 응답 없음)'
      : event.reason === 'run_ended' ? '거부 (작업 종료)'
      : { allow: '허용', allow_always: '허용 (같은 요청 계속 허용)', deny: '거부' }[event.decision] || event.decision;
    steps.appendChild(h(`<div class="${event.decision === 'deny' ? 'skip' : ''}" title="${esc(detail)}">- 승인: ${esc(tool)} ${esc(detail)} → ${esc(result)}</div>`));
    steps.scrollTop = steps.scrollHeight;
  }
  // A run can go on for several turns (a background task starts new ones), so each finished turn's
  // answer stays as its own block and the turn in progress shows its latest text below them.
  const turns = [];
  let live = '';
  let answerMeta = '';
  // A finished ask can be sent to Slack; what was sent (from the run record and its events) shows under the answer.
  const slack = box.querySelector('.slack-send');
  let runKind = '';
  let runPhase = '';
  const sends = [];
  const seenSends = new Set();
  const addSend = e => {
    const key = `${e.kind}:${e.delivery_id}:${e.at}`;
    if (!seenSends.has(key)) { seenSends.add(key); sends.push(e); }
  };
  const drawSlack = () => {
    const last = turns[turns.length - 1];
    // The Slack message written from an answer is sent from the answer itself, not from its own step.
    if (runKind !== 'ask' || runPhase === 'compose' || runPhase === 'send' || timing.status !== 'done' || !last || !last.text) { slack.innerHTML = ''; return; }
    if (slack.querySelector('.slack-panel')) return;
    slackBar(slack, runId, sends, last.text, refreshSends);
  };
  const refreshSends = () => api(`/api/runs/${runId}`).then(run => { (run.sends || []).forEach(addSend); slack.innerHTML = ''; drawSlack(); }).catch(() => {});
  const clock = at => at ? new Date(at * 1000).toLocaleTimeString('ko-KR', { hour12: false }) : '';
  const drawAnswer = () => {
    const atBottom = answer.scrollHeight - answer.scrollTop - answer.clientHeight < 40;
    const many = turns.length + (live ? 1 : 0) > 1;
    const block = (text, at, cls) => `<div class="turn${cls}">${many && at ? `<div class="turn-at">${clock(at)}</div>` : ''}${markdown(text)}</div>`;
    answer.innerHTML = turns.map(t => block(t.text, t.at, '')).join('') + (live ? block(live.text, live.at, ' live') : '') + answerMeta;
    if (atBottom) answer.scrollTop = answer.scrollHeight;
  };
  cancel.addEventListener('click', async () => { cancel.disabled = true; try { await api(`/api/runs/${runId}/cancel`, { body: {} }); } catch (e) { answer.insertAdjacentHTML('beforeend', errorBox(e)); } });

  // Progress line: running (elapsed, last activity, waiting for approval) or finished (duration).
  const progress = box.querySelector('.progress');
  const timing = { created: Date.now() / 1000, finished: null, last: Date.now() / 1000, status: 'running' };
  let ticker = null;
  function duration(seconds) {
    const s = Math.max(0, Math.round(seconds));
    return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`;
  }
  function drawProgress() {
    const now = Date.now() / 1000;
    const waiting = Object.keys(cards).length > 0;
    const asking = Object.keys(asked).length > 0;
    if (timing.status === 'running') {
      const parts = [`${duration(now - timing.created)} 경과`, `마지막 활동 ${duration(now - timing.last)} 전`];
      // The line is drawn once per mode and only its times change each second, so the hourglass keeps turning.
      const mode = waiting ? 'waiting' : asking ? 'asking' : 'running';
      if (progress.dataset.mode !== mode) {
        progress.dataset.mode = mode;
        progress.className = 'progress running';
        progress.innerHTML = waiting ? `<strong>${STATUS_ICON.waiting} 승인을 기다리는 중입니다.</strong> 아래 카드에서 허용이나 거부를 눌러 주세요. (<span class="times"></span>)`
          : asking ? `<strong>${STATUS_ICON.asking} 답변을 기다리는 중입니다.</strong> 아래 카드에서 고르거나 직접 입력해 주세요. (<span class="times"></span>)`
          : `<strong>${runningIcon()} 진행 중입니다.</strong> <span class="times"></span>`;
      }
      progress.querySelector('.times').textContent = parts.join(', ');
    } else {
      progress.dataset.mode = '';
      const took = timing.finished ? `, ${duration(timing.finished - timing.created)} 걸림` : '';
      // A preparation is never the end of a publish; the job's state is in the head of its first box.
      const step = box.dataset.phase === 'prepare' && timing.status === 'done';
      const label = step ? STATUS_LABEL.step : { done: '완료했습니다', failed: '실패했습니다', cancelled: '취소했습니다',
        interrupted: 'GUI 가 다시 시작되면서 중단됐습니다' }[timing.status] || timing.status;
      const icon = STATUS_ICON[step ? 'step' : timing.status];
      progress.className = `progress ${timing.status}`;
      progress.innerHTML = `<strong>${icon ? icon + ' ' : ''}${esc(label)}</strong>${took}`;
    }
  }
  function setStatus(status) {
    timing.status = status;
    report();
    cancel.hidden = status !== 'running';
    if (status === 'running' && !ticker) ticker = setInterval(() => { if (!box.isConnected) { clearInterval(ticker); return; } drawProgress(); }, 1000);
    if (status !== 'running' && ticker) { clearInterval(ticker); ticker = null; }
    drawProgress();
    drawSlack();
  }
  api(`/api/runs/${runId}`).then(run => {
    box.dataset.phase = run.phase;
    runKind = run.kind;
    runPhase = run.phase;
    (run.sends || []).forEach(addSend);
    // A publish confirmation repeats the first step's input, so it shows only its step name; a follow-up question or
    // instruction shows itself.
    const label = `<strong>${esc(KIND_LABEL[run.kind] || run.kind)}${PHASE_LABEL[run.phase] || ''}</strong>`;
    const followUp = run.parent && run.kind !== 'ask' ? ' <span class="chip">이어서 지시</span>' : '';
    box.querySelector('.title').innerHTML = !showPrompt ? '' : run.phase === 'confirm' ? label : `${label}${followUp}${sourceChip(run)}: ${esc(run.title)}`;
    timing.created = run.created;
    timing.finished = run.finished;
    timing.last = run.last_activity || run.created;
    setStatus(run.status);
  }).catch(() => {});

  const source = new EventSource(`/api/runs/${runId}/events` + (token() ? `?token=${encodeURIComponent(token())}` : ''));
  activeSources.push(source);
  source.onmessage = ev => {
    const event = JSON.parse(ev.data);
    timing.last = Date.now() / 1000;
    if (event.kind === 'tool') steps.appendChild(h(`<div>- ${esc(event.name)} ${esc(event.detail || '')}</div>`));
    else if (event.kind === 'tool_error') {
      const skipped = /permission|denied|can't be checked|requires approval|approve only/i.test(event.text);
      steps.appendChild(skipped
        ? h(`<div class="skip" title="${esc(event.text)}">- 권한 밖이라 건너뜀 (다른 방법으로 다시 시도합니다)</div>`)
        : h(`<div class="err">- 도구 오류: ${esc(event.text)}</div>`));
    }
    else if (event.kind === 'connector_needed') box.querySelector('.connectors').appendChild(connectorNotice(event));
    else if (event.kind === 'stderr') steps.appendChild(h(`<div class="err">- ${esc(event.text)}</div>`));
    else if (event.kind === 'approval') { approvalCard(event); report(); drawProgress(); refreshActive(); }
    else if (event.kind === 'approval_done') { approvalDone(event); report(); drawProgress(); refreshActive(); }
    else if (event.kind === 'question') { questionCard(event); report(); drawProgress(); refreshActive(); }
    else if (event.kind === 'question_done') { questionDone(event); report(); drawProgress(); refreshActive(); }
    else if (event.kind === 'approval_auto') steps.appendChild(h(`<div class="skip">- 자동 허용(${event.reason === 'auto' ? '승인 묻지 않기' : '이전에 계속 허용함'}): ${esc(event.tool)} ${esc(event.detail)}</div>`));
    else if (event.kind === 'text') { live = { text: event.text, at: event.at }; drawAnswer(); }
    else if (event.kind === 'slack_send' || event.kind === 'slack_send_uncertain') { addSend(event); drawSlack(); }
    else if (event.kind === 'result') {
      const text = event.text || (live && live.text) || '';
      if (text) turns.push({ text, at: event.at || (live && live.at) });
      live = '';
      const meta = [];
      if (event.turns) meta.push(`${event.turns}턴`);
      if (typeof event.cost === 'number') meta.push(`약 $${event.cost.toFixed(3)}`);
      answerMeta = meta.length ? `<p class="hint">${meta.join(', ')}</p>` : '';
      drawAnswer();
      if (event.denials && event.denials.length) {
        box.querySelector('.denials').innerHTML = `<div class="notice warn">실행하지 못한 도구가 있습니다. 승인 카드에서 거부했거나, 공유 준비 단계라 원격에 쓸 수 있는 명령이 막혔거나, 허용 목록 밖이었던 경우입니다. 자주 쓰는 도구라면 <code>dougle-gui --allow-tool &lt;규칙&gt;</code> 으로 미리 허용할 수 있습니다.<ul>${event.denials.map(d => `<li><code>${esc(d.tool)}</code> ${esc(d.detail)}</li>`).join('')}</ul></div>`;
      }
    } else if (event.kind === 'exit') {
      if (event.finished) timing.finished = event.finished;
      setStatus(event.status);
      if (document.hidden) document.title = `${STATUS_ICON[event.status] || `(${STATUS_LABEL[event.status] || event.status})`} Dougle`;
      box.querySelector('.log').open = false;
      if (event.status !== 'done' && !answer.textContent.trim()) answer.innerHTML = `<div class="notice bad">작업이 ${esc(STATUS_LABEL[event.status] || event.status)} 상태로 끝났습니다. 진행 과정을 확인해 주세요.</div>`;
    }
    steps.scrollTop = steps.scrollHeight;
  };
  source.addEventListener('end', () => {
    source.close();
    refreshActive();
    api(`/api/runs/${runId}`).then(run => onFinish && onFinish(run)).catch(() => {});
  });
  return box;
}

// A job and its steps (a publish preparation, then its confirmation, and any follow-up instructions), with the
// confirm button under a finished preparation that was not confirmed yet and a follow-up box under the last run.
async function renderChain(container, rootId, { onDone } = {}) {
  container.innerHTML = '';
  const wrap = h('<div class="chain"></div>');
  container.appendChild(wrap);
  let runs;
  try { runs = await api('/api/runs'); } catch (e) { container.innerHTML = errorBox(e); return; }
  const chain = runs.filter(r => rootOf(r) === rootId).sort((a, b) => a.created - b.created);
  if (!chain.length) { container.innerHTML = errorBox('not_found'); return; }
  const ids = [];
  const boxes = [];
  // The top state speaks for the whole job (its last run, as in the run list); a block that a later step
  // continued (a publish preparation) shows '이 단계 완료' rather than '완료'.
  const drawStates = () => {
    const last = boxes[boxes.length - 1];
    boxes.forEach((box, i) => {
      box.querySelector('.state').innerHTML = i === 0
        ? jobStateHtml({ status: last.dataset.status, pending: +last.dataset.pending, asking: +last.dataset.asking, phase: last.dataset.phase })
        : runStateHtml(box.dataset.status, +box.dataset.pending, box !== last && box.dataset.phase === 'prepare', +box.dataset.asking);
    });
  };
  const add = run => {
    if (ids.includes(run.id)) return;
    wrap.querySelectorAll(':scope > .panel.confirm, :scope > .panel.follow').forEach(el => el.remove());
    ids.push(run.id);
    const box = renderRun(wrap, run.id, { onState: drawStates, onFinish: done => {
      if (onDone) onDone(done);
      if (ids[ids.length - 1] !== run.id) return;
      confirmBox(done);
      followBox(wrap, done, next => { refreshActive(); add(next); });
    } });
    Object.assign(box.dataset, { status: run.status, pending: run.pending_approvals || 0, asking: run.pending_questions || 0, phase: run.phase });
    boxes.push(box);
    drawStates();
  };
  const confirmBox = async done => {
    if (done.phase !== 'prepare' || done.status !== 'done') return;
    const confirm = async (body, panel, button) => {
      button.disabled = true;
      try { const next = await api(`/api/runs/${done.id}/confirm`, { body }); refreshActive(); add(next); }
      catch (e) { panel.insertAdjacentHTML('beforeend', errorBox(e)); button.disabled = false; }
    };
    let plan = null;
    try { plan = await api(`/api/runs/${done.id}/plan`); } catch (_) { /* no comparison file: confirm the whole report */ }
    if (ids[ids.length - 1] !== done.id) return;
    // The plan arrives after the follow-up box is drawn; it goes right under the preparation, above that box.
    const place = panel => wrap.insertBefore(panel, wrap.querySelector(':scope > .panel.follow'));
    if (plan) return place(planPicker(plan, confirm));
    const panel = h(`<div class="panel confirm"><div class="notice warn">위 준비 결과에서 올라갈 내용, 제외된 자료, 민감정보 검사 결과를 확인해 주세요. 확인을 누르면 같은 세션에서 원격 저장소에 올립니다.</div>
      <div class="row" style="justify-content:flex-end"><button class="primary">이 내용으로 게시</button></div></div>`);
    place(panel);
    const button = panel.querySelector('button');
    button.addEventListener('click', () => confirm({}, panel, button));
  };
  chain.forEach(add);
  // A confirmation sent from another tab continues here.
  onRuns(wrap, list => list.filter(r => rootOf(r) === rootId && !ids.includes(r.id)).sort((a, b) => a.created - b.created).forEach(add));
}

// The comparison a publish preparation made with the remote package: what goes up or changes and what leaves it,
// each item picked one by one or a whole group at once. Remote knowledge not fetched yet is only counted, never
// offered for deletion. Publishing asks once more with the exact picked list.
const PLAN_CHANGE = { new: '새 항목', changed: '바뀜', conflict: '충돌(양쪽 모두 올림)' };
function planPicker(plan, confirm) {
  const groups = [
    ['add', '올리거나 바꿀 지식', '내 PC에만 있거나 원격과 달라진 지식입니다.'],
    ['remove', '원격에서 지울 지식', '정리하기로 지운 소스와 그 지식 중 팀 저장소에 남아 있는 것입니다.'],
  ];
  const row = (group, item) => `<label class="pick plan-item"><input type="checkbox" name="${group}" value="${esc(item.id)}" checked>
    <code>${esc(item.id)}</code>${item.kind === 'source' ? ' <span class="chip">소스</span>' : ''} <span class="msg">${esc(item.statement)}</span>
    ${group === 'add' || item.reason ? `<span class="hint">${esc(group === 'add' ? PLAN_CHANGE[item.change] || '' : item.reason)}</span>` : ''}</label>`;
  const section = ([group, title, hint]) => plan[group].length ? `<h3><label class="pick"><input type="checkbox" data-all="${group}" checked> ${esc(title)} <span class="chip" data-count="${group}"></span></label></h3>
    <p class="hint" style="margin-top:0">${esc(hint)}</p><div class="picks">${plan[group].map(item => row(group, item)).join('')}</div>` : '';
  const target = [plan.repository, plan.branch, plan.package].filter(Boolean).map(esc).join(' · ');
  const panel = h(`<div class="panel confirm plan"><h2 style="margin-top:0">원격과 비교한 결과</h2>
    ${target ? `<p class="hint" style="margin-top:0">${target}${plan.remote_commit ? ` · 원격 <code>${esc(plan.remote_commit.slice(0, 12))}</code>` : ''}</p>` : ''}
    ${plan.add.length || plan.remove.length ? groups.map(section).join('') : '<p class="empty">원격과 다른 점이 없습니다. 올릴 것이 없습니다.</p>'}
    ${plan.kept.length ? `<details><summary>지울 수 없어 남는 지식 ${plan.kept.length}개</summary><ul>${plan.kept.map(item => `<li><code>${esc(item.id)}</code> ${esc(item.statement)} <span class="hint">${esc(item.reason)}</span></li>`).join('')}</ul></details>` : ''}
    ${plan.remote_new ? `<div class="notice ok">원격에 아직 가져오지 않은 지식이 ${plan.remote_new}개 있습니다. 게시해도 그대로 남으며, <a href="#/fetch">가져오기</a>로 받을 수 있습니다.</div>` : ''}
    <div class="row" style="justify-content:flex-end"><span class="hint" data-picked style="margin-right:auto"></span><button class="primary" data-review>반영하기</button></div>
    <div data-review-box></div></div>`);
  const picked = group => [...panel.querySelectorAll(`input[name=${group}]:checked`)].map(i => i.value);
  const review = panel.querySelector('[data-review]');
  const sync = () => {
    panel.querySelectorAll('[data-all]').forEach(head => {
      const boxes = panel.querySelectorAll(`input[name=${head.dataset.all}]`);
      const on = [...boxes].filter(b => b.checked).length;
      head.checked = on > 0 && on === boxes.length;
      head.indeterminate = on > 0 && on < boxes.length;
      panel.querySelector(`[data-count=${head.dataset.all}]`).textContent = `${on}/${boxes.length}`;
    });
    const up = picked('add').length;
    const down = picked('remove').length;
    panel.querySelector('[data-picked]').textContent = `올림 ${up}개 · 삭제 ${down}개 선택`;
    review.disabled = !(up || down);
    panel.querySelector('[data-review-box]').innerHTML = '';
  };
  panel.querySelectorAll('[data-all]').forEach(head => head.addEventListener('change', () => {
    panel.querySelectorAll(`input[name=${head.dataset.all}]`).forEach(b => { b.checked = head.checked; });
    sync();
  }));
  panel.querySelectorAll('input[name=add], input[name=remove]').forEach(b => b.addEventListener('change', sync));
  // The last look before the write: the exact picked items, and that unpicked ones stay as they are on both sides.
  review.addEventListener('click', () => {
    const selection = { add: picked('add'), remove: picked('remove') };
    const list = (group, verb) => {
      const items = plan[group].filter(item => selection[group].includes(item.id));
      return items.length ? `<h3>${verb} ${items.length}개</h3><ul>${items.map(item => `<li><code>${esc(item.id)}</code> ${esc(item.statement)}</li>`).join('')}</ul>` : '';
    };
    const box = panel.querySelector('[data-review-box]');
    box.innerHTML = `<div class="notice warn">아래 내용을 팀 저장소에 반영합니다. 고르지 않은 항목은 내 PC와 원격 모두 그대로 둡니다.${selection.remove.length ? ' 지운 지식은 팀원이 다음에 가져오기를 하면 팀원의 더글에서도 빠집니다.' : ''}</div>
      ${list('add', '올림')}${list('remove', '삭제')}
      <div class="row" style="justify-content:flex-end"><button type="button" data-cancel>취소</button><button type="button" class="primary" data-go>이대로 반영</button></div>`;
    box.querySelector('[data-cancel]').addEventListener('click', () => { box.innerHTML = ''; });
    const go = box.querySelector('[data-go]');
    go.addEventListener('click', () => confirm({ selection }, box, go));
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  sync();
  return panel;
}

// Suggested follow-ups by kind and outcome: [button label, instruction, fill]. A `fill` one goes into the input to be
// completed (which item to leave out, how far to narrow) instead of being sent right away.
function followUps(run) {
  const ended = run.status !== 'done';
  const explain = ['실패 원인 설명', '실패한 원인과 지금 상태, 다음에 할 수 있는 일을 설명해 주세요.'];
  if (run.kind === 'connect') return ended
    ? [['중단된 지점부터 이어서 연결', '중단된 지점부터 이어서 연결해 주세요.'], ['범위를 줄여 다시 시도', '범위를 줄여 다시 시도해 주세요. 줄일 범위: ', true], explain]
    : [['읽지 못한 부분 이어서 연결', '이번에 읽지 못한 부분을 이어서 연결해 주세요.'], ['범위를 줄여 다시 시도', '범위를 줄여 다시 시도해 주세요. 줄일 범위: ', true]];
  if (run.kind === 'fetch') return ended
    ? [['중단된 지점부터 이어서 가져오기', '중단된 지점부터 이어서 가져와 주세요.'], explain]
    : [['충돌 항목 설명', '이번에 가져오면서 생긴 충돌과 미해결 항목을 설명해 주세요.']];
  if (run.kind === 'publish' && run.phase === 'prepare') return ended
    ? [['다시 준비', '같은 범위로 게시 준비를 다시 해 주세요.'], explain]
    : [['이 항목을 빼고 다시 준비', '다음 항목을 빼고 게시 준비를 다시 해 주세요: ', true], ['민감정보 검사 결과 설명', '민감정보 검사 결과와 제외한 자료를 자세히 설명해 주세요.']];
  if (run.kind === 'publish') return ended
    ? [['게시 상태 확인', '원격 저장소를 읽기만 해서 이번 게시가 반영됐는지 확인해 주세요.'], ['다시 준비', '같은 범위로 게시 준비를 다시 해 주세요.'], explain]
    : [];
  if (run.kind === 'remove') return ended
    ? [['중단된 지점부터 이어서 정리', '중단 기록과 백업을 확인하고 중단된 지점부터 이어서 정리해 주세요.'], explain]
    : [['남긴 항목 설명', '지우지 않고 남긴 항목과 그 이유를 설명해 주세요.']];
  return ended ? [explain] : [];
}

// Under the last finished run of a job: an instruction box that continues the same Claude session, plus suggestions.
// A publish follow-up runs as another preparation (remote writes blocked); only the confirm button publishes.
function followBox(wrap, done, onStart) {
  if (!done.session || done.status === 'running') return;
  const quick = followUps(done);
  const publish = done.kind === 'publish';
  const panel = h(`<form class="panel follow"><label style="margin-top:0">이어서 지시하기</label>
    ${quick.length ? `<div class="row quick">${quick.map(([label, , fill], i) => `<button type="button" data-q="${i}"${fill ? ' title="입력칸에 채운 뒤 내용을 덧붙여 보내 주세요."' : ''}>${esc(label)}${fill ? ' …' : ''}</button>`).join('')}</div>` : ''}
    <textarea name="text" placeholder="같은 세션에서 이어서 할 일을 적어 주세요."></textarea>
    <p class="hint">${publish ? '이어서 지시해도 게시 준비 단계로 실행되어 원격 저장소에는 쓰지 않습니다. 실제 반영은 위의 확인 버튼으로만 합니다.' : '같은 작업의 대화를 이어 갑니다. 앞에서 읽은 내용과 진행 기록을 그대로 씁니다.'}</p>
    <div class="row" style="justify-content:flex-end"><button class="primary">보내기</button></div></form>`);
  wrap.appendChild(panel);
  const send = async text => {
    if (!text.trim()) return;
    panel.querySelectorAll('button, textarea').forEach(c => { c.disabled = true; });
    try { onStart(await startRun(done.kind, text, done.session)); }
    catch (e) { panel.insertAdjacentHTML('beforeend', errorBox(e)); panel.querySelectorAll('button, textarea').forEach(c => { c.disabled = false; }); }
  };
  panel.querySelectorAll('[data-q]').forEach(button => button.addEventListener('click', () => {
    const [, text, fill] = quick[Number(button.dataset.q)];
    if (!fill) return send(text);
    panel.text.value = text;
    panel.text.focus();
  }));
  panel.addEventListener('submit', ev => { ev.preventDefault(); send(panel.text.value); });
}

// Views that follow the run list register here; the sidebar poll feeds them, so runs started in other
// tabs show up without a reload. A listener goes away once its element leaves the page.
const runListeners = new Map();
function onRuns(el, fn) { runListeners.set(el, fn); }

async function refreshActive() {
  const el = document.getElementById('active-run');
  try {
    const runs = await api('/api/runs');
    runListeners.forEach((fn, owner) => { if (owner.isConnected) fn(runs); else runListeners.delete(owner); });
    const running = runs.find(r => r.status === 'running');
    const waiting = running && running.pending_approvals > 0;
    const asking = running && running.pending_questions > 0;
    // Redrawn only when it changes, so the polled sidebar does not restart the hourglass every few seconds.
    const html = running ? `<a href="#/run/${running.id}">${esc(KIND_LABEL[running.kind])} ${waiting ? `<strong>${statusText('waiting')}</strong>` : asking ? `<strong>${statusText('asking')}</strong>` : runningText()}</a>` : '';
    if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; }
    if (waiting || asking) document.title = `${STATUS_ICON[waiting ? 'waiting' : 'asking']} Dougle`;
    else if (!document.hidden) document.title = 'Dougle';
  } catch (_) { el.textContent = ''; el.dataset.html = ''; }
}

async function startRun(kind, input, session) {
  const body = { kind, input };
  if (session) body.session = session;
  const run = await api('/api/runs', { body });
  refreshActive();
  return run;
}

// ---- pages ---------------------------------------------------------------
async function pageKnowledge() {
  setView('<h1>지식</h1><p class="sub">불러오는 중입니다…</p>');
  let overview, topics;
  try { [overview, topics] = await Promise.all([api('/api/overview'), api('/api/topics')]); }
  catch (e) { return setView('<h1>지식</h1>' + errorBox(e)); }
  if (!overview.exists) {
    return setView(`<h1>지식</h1><div class="panel"><p><code>${esc(overview.root)}</code> 에 아직 지식이 없습니다.</p>
      <p>먼저 <a href="#/connect">연결하기</a>로 자료를 연결하거나 <a href="#/fetch">가져오기</a>로 팀 지식을 받아 주세요.</p></div>`);
  }
  const fresh = overview.freshness || {};
  // Only repositories whose fetched knowledge is here; a package deleted here or only published to is not shown.
  const bindings = (overview.bindings || []).filter(b => b.holds_knowledge || b.pending).map(b => `<tr>
      <td><a href="https://${esc(b.repository)}" target="_blank" rel="noopener noreferrer">${esc(b.repository.replace(/^github\.com\//, ''))}</a></td>
      <td>${esc(b.project)}</td>
      <td>${commitLink(b.repository, b.merged) || '아직 없음'}</td>
      <td class="nowrap">${b.operation_kind === 'fetch' && b.operation_at ? esc(when(b.operation_at)) : '-'}</td>
      <td>${commitLink(b.repository, b.published) || '없음'}</td>
      <td>${b.pending ? '<span class="chip warn">작업 미완료</span>' : '<span class="chip ok">정상</span>'}</td></tr>`).join('');
  setView(`
    <h1>지식</h1><p class="sub"><code>${esc(overview.root)}</code></p>
    <div class="stats">
      <div class="stat"><b>${overview.topics}</b><span>토픽</span></div>
      <div class="stat"><b>${overview.claims}</b><span>claim</span></div>
      <div class="stat"><b>${overview.sources}</b><span>소스</span></div>
      <div class="stat"><b>${fresh.needs_recheck || 0}</b><span>재확인 필요</span></div>
      <div class="stat"><b>${overview.conflicts}</b><span>충돌, 미해결 표시</span></div>
    </div>
    ${legend('knowledge')}
    ${bindings ? `<div class="panel"><h2 style="margin-top:0">연결된 팀 지식 저장소</h2>
      <table class="list"><thead><tr><th>저장소</th><th>지식 패키지</th><th title="팀 저장소에서 마지막으로 가져온 커밋">가져온 버전</th><th>가져온 일시</th><th title="이 PC에서 마지막으로 올린 커밋">올린 버전</th><th>상태</th></tr></thead><tbody>${bindings}</tbody></table>
      <p class="hint">지식 패키지는 팀 저장소에 공유되는 단위입니다(예: receiving). 저장소 하나에 여러 패키지가 있을 수 있습니다. 팀 지식 저장소에서 가져온 내용은 이 PC에서 원본을 직접 확인한 것이 아니라 모두 '재확인 필요'로 표시됩니다. 관련 질문을 하면 그때 원본을 다시 확인하고 답합니다.</p></div>` : ''}
    <form class="search" id="search"><input type="text" name="q" placeholder="토픽, claim, 소스 검색 (예: 회송 메일)" autocomplete="off"><button class="primary">검색</button></form>
    <div id="results"></div>
    <h2>토픽 ${topics.length}개</h2>
    <div class="grid">${topics.map(t => `
      <a class="card" href="#/topic/${encodeURIComponent(t.key)}">
        <h3>${esc(t.title)}</h3><p>${esc(t.about)}</p>
        <div class="chips"><span class="chip">claim ${t.claims}</span>${Object.entries(t.freshness).map(([k, v]) => freshChip(k, v)).join('')}${chip(t.imported ? MARKS.imported : MARKS.local)}${t.conflicts ? chip(MARKS.conflict, ' ' + t.conflicts) : ''}${t.collection ? `<span class="chip">${esc(t.collection)}</span>` : ''}</div>
      </a>`).join('')}</div>`);
  const form = document.getElementById('search');
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const q = form.q.value.trim();
    const results = document.getElementById('results');
    if (!q) { results.innerHTML = ''; return; }
    results.innerHTML = '<p class="sub">검색 중입니다…</p>';
    try {
      const hits = await api('/api/search?q=' + encodeURIComponent(q));
      results.innerHTML = `<div class="panel"><div class="row" style="justify-content:space-between"><strong>검색 결과 ${hits.length}건</strong><a href="#/ask?q=${encodeURIComponent(q)}">이 내용으로 질문하기 →</a></div>${hits.length ? hits.map(hit => {
        const href = hit.type === 'source' ? `#/source/${encodeURIComponent(hit.key)}` : `#/topic/${encodeURIComponent(hit.key)}${hit.claim ? '/' + encodeURIComponent(hit.claim) : ''}`;
        const kind = { topic: '토픽', claim: 'claim', source: '소스' }[hit.type];
        return `<div class="result"><div class="row"><span class="chip">${kind}</span><a href="${href}">${esc(hit.title)}</a>${hit.freshness ? freshChip(hit.freshness) : ''}</div><div class="snip">${esc(hit.snippet)}</div></div>`;
      }).join('') : '<p class="empty">일치하는 지식이 없습니다. 질문하기에서 원본을 찾아보게 할 수 있습니다.</p>'}</div>`;
    } catch (e) { results.innerHTML = errorBox(e); }
  });
}

async function pageTopic(key, claimId) {
  setView('<p class="sub">불러오는 중입니다…</p>');
  let topic;
  try { topic = await api('/api/topics/' + encodeURIComponent(key)); }
  catch (e) { return setView(errorBox(e)); }
  setView(`
    <p class="sub"><a href="#/">← 지식</a></p>
    <h1>${esc(topic.title)}</h1>
    <div class="chips" style="margin-bottom:14px">${chip(topic.imported ? MARKS.imported : MARKS.local)}${Object.entries(topic.freshness).map(([k, v]) => freshChip(k, v)).join('')}</div>
    <div class="panel">${markdown(topic.header)}</div>
    ${legend('knowledge')}
    <div class="row" style="margin:10px 0"><a href="#/ask?q=${encodeURIComponent(topic.title + '에 대해 알려 주세요')}"><button>이 토픽으로 질문하기</button></a></div>
    <div class="panel">${topic.claims.length ? topic.claims.map(c => `
      <section class="claim${c.id === claimId ? ' target' : ''}" id="claim-${esc(c.id)}">
        <h3><span class="cid">${esc(c.id)}</span> ${esc(c.title)}</h3>
        <div class="chips" style="margin-bottom:6px">${provenanceChip(c.provenance)}${freshChip(c.freshness)}${c.conflict ? chip(MARKS.conflict) : ''}</div>
        ${markdown(c.body)}
      </section>`).join('') : markdown(topic.text)}</div>`);
  if (claimId) { const el = document.getElementById('claim-' + claimId); if (el) el.scrollIntoView({ block: 'start' }); }
}

async function pageSources() {
  setView('<h1>소스</h1><p class="sub">불러오는 중입니다…</p>');
  let sources;
  try { sources = await api('/api/sources'); } catch (e) { return setView('<h1>소스</h1>' + errorBox(e)); }
  setView(`<h1>소스</h1><p class="sub">지식의 근거가 되는 원본 기록입니다. 원본 자체는 바뀌지 않습니다.</p>
    ${legend('source')}
    <div class="panel"><table class="list"><thead><tr><th>ID</th><th>대상</th><th>상태</th><th>관찰</th></tr></thead><tbody>
    ${sources.map(s => `<tr><td><a href="#/source/${encodeURIComponent(s.key)}">${esc(s.key)}</a></td><td class="msg">${esc(s.title.replace(/^S\d+\s*[—-]\s*/, ''))}</td><td>${stateChip(s.state)}</td><td>${esc(s.observed).slice(0, 40)}</td></tr>`).join('')}
    </tbody></table>
    ${sources.length ? '' : '<p class="empty">소스가 없습니다. <a href="#/connect">연결하기</a>로 자료를 연결하거나 <a href="#/fetch">가져오기</a>로 팀 지식을 받아 주세요.</p>'}</div>`);
}

async function pageSource(key) {
  setView('<p class="sub">불러오는 중입니다…</p>');
  let source;
  try { source = await api('/api/sources/' + encodeURIComponent(key)); } catch (e) { return setView(errorBox(e)); }
  setView(`<p class="sub"><a href="#/sources">← 소스</a></p><h1>${esc(source.title)}</h1>
    <div class="chips" style="margin-bottom:14px">${stateChip(source.state)}${chip(source.imported ? MARKS.imported : MARKS.local)}</div>
    <div class="panel">${markdown(source.text.split('\n').slice(1).join('\n'))}</div>
    ${legend('source')}`);
}

// Ask keeps one conversation per tab: follow-ups resume the same Claude session.
const thread = { session: null, items: [] };
async function pageAsk(params) {
  setView(`<h1>질문하기</h1><p class="sub">연결한 지식과 원본을 근거로 답합니다. 이어서 질문하면 같은 대화로 이어집니다.</p>
    <div class="thread" id="thread"></div>
    <form id="ask" class="panel"><textarea name="q" placeholder="예: 회송/폐기 배치는 어떤 조건으로 대상을 뽑나요?"></textarea>
      <div class="row" style="justify-content:space-between;margin-top:8px"><button type="button" id="reset">새 대화</button><button class="primary">질문하기</button></div></form>`);
  const box = document.getElementById('thread');
  const form = document.getElementById('ask');
  const toBottom = followBottom(box);
  const draw = () => {
    box.innerHTML = '';
    for (const item of thread.items) {
      box.appendChild(h(`<div class="msg q">${esc(item.q)}</div>`));
      const wrap = h('<div class="msg"></div>');
      box.appendChild(wrap);
      renderRun(wrap, item.run, { showPrompt: false, onFinish: run => { if (run.session) thread.session = run.session; } });
    }
  };
  draw();
  if (params.get('q')) form.q.value = params.get('q');
  document.getElementById('reset').addEventListener('click', () => { closeStreams(); thread.session = null; thread.items = []; draw(); });
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const q = form.q.value.trim();
    if (!q) return;
    form.querySelector('.primary').disabled = true;
    try {
      const run = await startRun('ask', q, thread.session);
      thread.items.push({ q, run: run.id });
      form.q.value = '';
      box.appendChild(h(`<div class="msg q">${esc(q)}</div>`));
      const wrap = h('<div class="msg"></div>');
      box.appendChild(wrap);
      renderRun(wrap, run.id, { showPrompt: false, onFinish: done => { if (done.session) thread.session = done.session; form.querySelector('.primary').disabled = false; } });
      toBottom();
    } catch (e) {
      form.insertAdjacentHTML('beforeend', errorBox(e));
      form.querySelector('.primary').disabled = false;
    }
  });
}

// A package fetched before offers an update only when the team repository changed it since; when that could not
// be checked (GitHub did not answer), it keeps the plain re-fetch.
function pickButton(i, linked, p) {
  if (!linked) return `<button class="primary" data-pick="${i}">가져오기</button>`;
  if (p.changed === false) return '';
  if (p.changed === true) return `<button class="primary" data-pick="${i}" title="팀 저장소에서 바뀐 부분만 합칩니다.">업데이트</button>`;
  return `<button data-pick="${i}" title="바뀐 내용이 있는지 확인하지 못했습니다. 다시 가져오면 바뀐 부분만 합칩니다.">다시 가져오기</button>`;
}

// A package's manifest as a small table: where it came from, when it was observed, what it covers and leaves out.
// Long lists show their first items and fold the rest, so a package with many sources stays short until opened.
const PACKAGE_LIST_SHOWN = 4;
function foldedList(items, label) {
  const li = list => `<ul>${list.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
  if (items.length <= PACKAGE_LIST_SHOWN) return li(items);
  return li(items.slice(0, PACKAGE_LIST_SHOWN))
    + `<details><summary>${label} ${items.length - PACKAGE_LIST_SHOWN}개 더 보기</summary>${li(items.slice(PACKAGE_LIST_SHOWN))}</details>`;
}
function packageInfo(p) {
  const rows = [];
  if (p.origin) {
    const url = (p.origin.match(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+/) || [''])[0];
    const rest = url ? p.origin.slice(url.length) : '';
    rows.push(['원본', url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url.replace('https://github.com/', ''))}</a>${esc(rest)}` : esc(p.origin)]);
  }
  if (p.observed) {
    const [period, ...note] = p.observed.split(' (');
    rows.push(['관찰 기간', `${esc(period)}${note.length ? `<div class="hint">(${esc(note.join(' ('))}</div>` : ''}`]);
  }
  const scope = p.scope_items && p.scope_items.length ? p.scope_items : [p.scope || p.title].filter(Boolean);
  if (scope.length) rows.push([`포함 범위${scope.length > 1 ? ` <span class="hint">${scope.length}</span>` : ''}`, foldedList(scope, '범위')]);
  if (p.excluded && p.excluded.length) {
    rows.push([`제외 <span class="hint">${p.excluded.length}</span>`,
      `<details><summary>공유하지 않은 항목 ${p.excluded.length}개 보기</summary><ul>${p.excluded.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>`]);
  }
  return rows.length ? `<table class="list pkg-info"><tbody>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</tbody></table>` : '';
}

// Default repository and package from the first sharing binding, if any.
async function sharingDefaults() {
  let bindings = [];
  try { bindings = (await api('/api/overview')).bindings || []; } catch (_) { /* store may be empty */ }
  const b = bindings[0];
  return { bindings, repo: b ? 'https://' + b.repository : '', project: b ? b.project : '' };
}
function sameRepo(a, b) {
  const norm = v => String(v || '').trim().replace(/^https?:\/\//, '').replace(/\.git$/, '').replace(/\/+$/, '').toLowerCase();
  return norm(a) && norm(a) === norm(b);
}
function commitLink(repository, sha) {
  if (!sha) return '';
  const short = esc(sha.slice(0, 7));
  return /^github\.com\/[\w.-]+\/[\w.-]+$/.test(repository)
    ? `<a href="https://${esc(repository)}/commit/${esc(sha)}" target="_blank" rel="noopener noreferrer"><code>${short}</code></a>`
    : `<code>${short}</code>`;
}
function when(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
}

// How connect, publish and fetch move knowledge; the current step is highlighted.
function flowGuide(active) {
  const edge = (kind, label) => `<div class="edge${kind === active ? ' on' : ''}">${label}</div>`;
  return `<div class="flow" aria-label="지식이 오가는 흐름">
    <div class="node"><b>원본 자료</b><small>코드, 문서, DB 등</small></div>
    ${edge('connect', '연결하기 →')}
    <div class="node"><b>내 지식</b><small>내 PC에만 저장</small></div>
    <div class="edges">${edge('publish', '공유하기 →')}${edge('fetch', '← 가져오기')}</div>
    <div class="node"><b>팀 지식 저장소</b><small>GitHub, 팀원과 함께 씀</small></div>
  </div>`;
}

function bindRunForm(id, kind, build) {
  const form = document.getElementById(id);
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const out = document.getElementById('out');
    try {
      const run = await startRun(kind, build(form));
      await renderChain(out, rootOf(run));
      followRun(out);
    } catch (e) { out.innerHTML = errorBox(e); }
  });
}

function pageConnect() {
  setView(`<h1>연결하기</h1><p class="sub">원본 자료를 읽어 업무 지식으로 정리합니다. 원본은 읽기만 하고 바꾸지 않습니다.</p>
    ${flowGuide('connect')}
    <div class="notice ok">연결한 지식은 내 PC에만 저장됩니다. 팀과 나누려면 <a href="#/publish">공유하기</a>를 실행해 주세요.</div>
    <form class="panel" id="connect"><label for="connect-target" style="margin-top:0">연결할 자료</label>
      <input type="text" id="connect-target" name="target" placeholder="로컬 경로, GitHub, Confluence 링크 등 (예: ~/work/receiving-service)">
      <p class="hint">Confluence, DB 등은 Claude 에 해당 서비스 연결이 있어야 읽을 수 있습니다.</p>
      <div class="row" style="justify-content:flex-end;margin-top:8px"><button class="primary">연결하기</button></div></form>
    <div id="out"></div>`);
  bindRunForm('connect', 'connect', form => form.target.value.trim());
}

async function pageFetch() {
  const { bindings, repo } = await sharingDefaults();
  setView(`<h1>가져오기</h1><p class="sub">팀이 공유한 지식을 내 지식에 합칩니다. 내 지식과 정정은 덮어쓰지 않고, 가져온 내용은 재확인 필요로 표시됩니다. 원격 저장소에는 쓰지 않습니다.</p>
    ${flowGuide('fetch')}
    <form class="panel" id="lookup">
      <label for="fetch-repo" style="margin-top:0">팀 지식 저장소</label>
      <div class="search" style="margin:0"><input type="text" id="fetch-repo" name="repo" value="${esc(repo)}" placeholder="https://github.com/org/knowledge"><button>가져올 수 있는 지식 패키지 보기</button></div>
      <p class="hint">GitHub 저장소만 지원합니다. 내 PC의 gh 로그인으로 저장소를 읽기만 합니다.</p></form>
    <div id="packages"></div>
    <div id="out"></div>`);
  const lookup = document.getElementById('lookup');
  const list = document.getElementById('packages');
  const show = async () => {
    const target = lookup.repo.value.trim();
    if (!target) { list.innerHTML = errorBox('empty_repo'); return; }
    list.innerHTML = '<p class="sub">저장소를 확인하는 중입니다…</p>';
    let data;
    try { data = await api('/api/remote/packages?repo=' + encodeURIComponent(target)); }
    catch (e) { list.innerHTML = errorBox(e); return; }
    if (!data.packages.length) {
      list.innerHTML = `<div class="panel"><p class="empty">이 저장소에서 가져올 수 있는 지식 패키지를 찾지 못했습니다. 지식 패키지는 <code>knowledge/&lt;패키지 이름&gt;/manifest.md</code> 형태로 올라가 있어야 합니다.</p></div>`;
      return;
    }
    list.innerHTML = `<div class="panel"><h2 style="margin-top:0">가져올 수 있는 지식 패키지 ${data.packages.length}개</h2><p class="hint" style="margin-top:-4px">지식 패키지는 팀 저장소에 공유되는 단위입니다(예: receiving). 저장소 하나에 여러 패키지가 있을 수 있습니다.</p>${data.packages.map((p, i) => {
      const linked = bindings.find(b => sameRepo(b.repository, data.repository) && b.project === p.project);
      return `<div class="result"><div class="row" style="justify-content:space-between"><div>
          <strong>${esc(p.project)}</strong> <span class="chip">토픽 ${p.topics}</span>${p.exported ? ` <span class="chip">공유일 ${esc(p.exported)}</span>` : ''}${p.branch !== data.default_branch ? ` <span class="chip">${esc(p.branch)} 브랜치</span>` : ''}${linked ? ` <span class="chip accent" title="이전에 가져온 적이 있습니다. 다시 가져오면 바뀐 부분만 합칩니다.">가져온 적 있음 (${esc((linked.merged || '').slice(0, 7))})</span>` : ''}${linked && p.changed === true ? ` <span class="chip warn" title="${esc(`${p.latest_message || ''}\n${p.latest_at ? when(p.latest_at) : ''}`.trim())}">새 변경 있음 (${esc((p.latest || '').slice(0, 7))})</span>` : ''}${linked && p.changed === false ? ' <span class="chip ok" title="가져온 뒤 팀 저장소에서 이 지식 패키지가 바뀌지 않았습니다.">최신</span>' : ''}${p.format && p.format !== 'dougle-knowledge/v1' ? ` <span class="chip bad">지원하지 않는 형식 ${esc(p.format)}</span>` : ''}
        </div>${pickButton(i, linked, p)}</div>
        ${packageInfo(p)}</div>`;
    }).join('')}<p class="hint">다시 가져오면 내 PC에서 바뀐 내용과 정정은 유지하고, 팀 저장소에서 바뀐 부분만 합칩니다.</p></div>`;
    list.querySelectorAll('[data-pick]').forEach(button => button.addEventListener('click', async () => {
      const p = data.packages[Number(button.dataset.pick)];
      const branch = p.branch !== data.default_branch ? ` (${p.branch} 브랜치)` : '';
      const out = document.getElementById('out');
      try {
        const run = await startRun('fetch', `https://${data.repository}${branch} 의 ${p.project} 지식 패키지(${p.path})를 가져와 합쳐 주세요`);
        await renderChain(out, rootOf(run));
        followRun(out);
      } catch (e) { out.innerHTML = errorBox(e); }
    }));
  };
  lookup.addEventListener('submit', ev => { ev.preventDefault(); show(); });
  if (repo) show();
}

async function pagePublish() {
  const { bindings, repo, project } = await sharingDefaults();
  let topics = [];
  try { topics = await api('/api/topics'); } catch (_) { /* store may be empty */ }
  const local = topics.filter(t => !t.imported);
  setView(`<h1>공유하기</h1><p class="sub">내 지식을 팀 저장소의 지식 패키지와 비교해 반영합니다. 준비 단계에서 올리거나 바꿀 지식과 원격에서 지울 지식을 보여 주고, 고른 항목만 한 번 더 확인한 뒤 반영합니다.</p>
    ${flowGuide('publish')}
    <form class="panel" id="publish">
      <label for="publish-repo" style="margin-top:0">대상 저장소</label>
      <input type="text" id="publish-repo" name="repo" value="${esc(repo)}" placeholder="https://github.com/org/knowledge">
      <label for="publish-scope">공유할 지식 패키지</label>
      <input type="text" id="publish-scope" name="scope" value="${esc(project)}" placeholder="지식 패키지 이름 (예: receiving)">
      <p class="hint">지식 패키지는 팀 저장소에 공유되는 단위입니다(예: receiving). 저장소 하나에 여러 패키지가 있을 수 있습니다. 새 이름을 적으면 새 패키지로 올라가고, 기존 이름을 적으면 그 패키지에 합쳐집니다. 저장소만 적으면 내 지식 전체를 올리지 않습니다. 준비 단계에서는 원격 쓰기(git push 등)를 막고, 읽기와 쓰기 모두 가능한 gh api는 실행 전에 승인 카드로 묻습니다.</p>
      <div id="existing"></div>
      <label>공유할 토픽 (선택)</label>
      ${local.length ? `<p class="hint" style="margin-top:0">내 PC에서 직접 연결한 토픽입니다. 고르면 그 토픽만 올리고, 고르지 않으면 패키지 이름에 해당하는 지식을 올립니다. 이미 공유한 토픽도 여기 보일 수 있으며, 다시 공유하면 바뀐 부분만 올라갑니다.</p>
        <div class="picks">${local.map(t => `<label class="pick"><input type="checkbox" name="topic" value="${esc(t.title)}"> ${esc(t.title)} <span class="chip">claim ${t.claims}</span></label>`).join('')}</div>`
      : '<p class="hint" style="margin-top:0">내 PC에서 직접 연결한 토픽이 없습니다. 지금 있는 지식은 모두 팀 저장소에서 가져온 것입니다. <a href="#/connect">연결하기</a>로 자료를 연결하면 여기 표시됩니다.</p>'}
      <div class="row" style="justify-content:flex-end;margin-top:8px"><button class="primary">게시 준비</button></div></form>
    <div id="out"></div>`);
  const form = document.getElementById('publish');
  const showExisting = () => {
    const match = bindings.find(b => sameRepo(b.repository, form.repo.value) && form.scope.value.trim().split(/\s+/)[0] === b.project);
    document.getElementById('existing').innerHTML = match ? `<div class="notice ok">이 저장소에는 이미 <strong>${esc(match.project)}</strong> 지식 패키지가 있습니다. 덮어쓰지 않고 원격 내용과 합쳐 올립니다.
      <ul><li>팀원이 추가한 내용은 그대로 둡니다.</li><li>같은 항목을 양쪽에서 다르게 바꿨으면 둘 다 남기고 충돌로 표시합니다.</li><li>합친 결과가 원격과 같으면 아무것도 올리지 않습니다.</li></ul></div>` : '';
  };
  form.repo.addEventListener('input', showExisting);
  form.scope.addEventListener('input', showExisting);
  showExisting();
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const out = document.getElementById('out');
    try {
      const target = form.repo.value.trim();
      const scope = form.scope.value.trim();
      if (!target || !scope) throw new Error(!target ? 'empty_repo' : 'empty_scope');
      const picked = [...form.querySelectorAll('input[name=topic]:checked')].map(i => i.value);
      const request = picked.length
        ? `${target} 의 ${scope} 지식 패키지에 다음 토픽을 공유해 주세요: ${picked.join(', ')}`
        : `${target} 에 ${scope} 지식 패키지를 공유해 주세요`;
      const run = await startRun('publish', request);
      await renderChain(out, rootOf(run));
      followRun(out);
    } catch (e) { out.innerHTML = errorBox(e); }
  });
}

// Cleanup: pick connected sources and fetched packages, see what the choice touches (counted read-only by the
// server), then hand the exact IDs to dougle-remove for deletion. The GUI itself never changes ~/.dougle.
const REMOVE_NOTES = [
  '소스는 그 소스에만 기댄 지식을 지우고, 다른 근거가 있는 지식은 남깁니다.',
  '지식 패키지는 그 패키지에서 가져온 토픽을 내가 덧붙인 주장·정정까지 통째로 지우고 연결을 끊습니다.',
  '지우기 전에 백업을 남기므로 필요하면 되살릴 수 있습니다.',
  '팀 저장소는 바뀌지 않습니다. 지운 소스는 다음 공유하기에서 원격 삭제 후보로 나와, 골라서 반영하면 팀 저장소에서도 빠집니다.',
  '원본 자료(코드, 문서, DB)는 건드리지 않습니다.',
];
async function pageRemove() {
  setView('<h1>정리하기</h1><p class="sub">불러오는 중입니다…</p>');
  let sources, overview;
  try { [sources, overview] = await Promise.all([api('/api/sources'), api('/api/overview')]); }
  catch (e) { return setView('<h1>정리하기</h1>' + errorBox(e)); }
  // A package already deleted here has nothing left to remove; one whose deletion stopped midway stays to resume.
  const bindings = (overview.bindings || []).filter(b => b.holds_knowledge || b.pending);
  const box = (group, value, pkg = '') => `<input type="checkbox" name="${group}" value="${esc(value)}"${pkg ? ` data-package="${esc(pkg)}"` : ''} aria-label="${esc(value)} 선택">`;
  const all = group => `<input type="checkbox" data-all="${group}" aria-label="모두 선택">`;
  // The selection and the delete button sit on top and stay in view while a long source list scrolls;
  // the confirmation opens right under them. Packages come first: there are usually far fewer of them.
  setView(`<h1>정리하기</h1><p class="sub">더 이상 쓰지 않는 소스나 가져온 팀 지식 패키지를 삭제합니다. GUI 는 고른 대상을 dougle-remove 스킬에 넘길 뿐입니다.</p>
    <div class="notice ok"><ul style="margin:0;padding-left:18px">${REMOVE_NOTES.map(text => `<li>${esc(text)}</li>`).join('')}</ul></div>
    <form id="remove">
      <div class="panel remove-bar"><div class="row" style="justify-content:flex-end;margin:0"><span class="hint" id="picked" style="margin-right:auto"></span>
        <button type="button" class="danger" data-action="delete" disabled>삭제</button></div></div>
      <div id="confirm"></div><div id="out"></div>
      <div class="panel">
      <h2 style="margin-top:0">가져온 팀 지식 패키지 ${bindings.length}개</h2>
      <p class="hint" style="margin-top:0">패키지를 지우면 연결이 끊깁니다. 그 패키지에서 가져온 지식과 소스가 이 PC에서 지워지고, 팀 저장소는 그대로입니다.</p>
      ${bindings.length ? `<table class="list"><thead><tr><th>${all('package')}</th><th>저장소</th><th>지식 패키지</th><th>가져온 버전</th><th>상태</th></tr></thead><tbody>
        ${bindings.map(b => `<tr><td>${box('package', b.id)}</td><td>${esc(b.repository.replace(/^github\.com\//, ''))}</td><td>${esc(b.project)}</td><td>${commitLink(b.repository, b.merged) || '아직 없음'}</td><td>${b.pending ? '<span class="chip warn">작업 미완료</span>' : '<span class="chip ok">정상</span>'}</td></tr>`).join('')}
        </tbody></table>` : '<p class="empty">가져온 팀 지식 패키지가 없습니다.</p>'}
      <h2>연결한 소스 ${sources.length}개</h2>
      ${sources.length ? `<table class="list"><thead><tr><th>${all('source')}</th><th>ID</th><th>대상</th><th>상태</th><th>출처</th></tr></thead><tbody>
        ${sources.map(s => `<tr><td>${box('source', s.key, bindings.some(b => b.id === s.package) ? s.package : '')}</td><td><a href="#/source/${encodeURIComponent(s.key)}">${esc(s.key)}</a></td><td class="msg">${esc(s.title.replace(/^S\d+\s*[—-]\s*/, ''))}</td><td>${stateChip(s.state)}</td><td>${chip(s.imported ? MARKS.imported : MARKS.local)}</td></tr>`).join('')}
        </tbody></table>` : '<p class="empty">연결한 소스가 없습니다.</p>'}
      </div>
    </form>`);
  const form = document.getElementById('remove');
  // A source locked by its picked package goes with that package, so it is not sent as a target of its own.
  const picked = group => [...form.querySelectorAll(`input[name=${group}]:checked`)].filter(i => !i.disabled).map(i => i.value);
  const withPackage = () => form.querySelectorAll('input[name=source][data-package]:checked:disabled').length;
  // Picking a package picks and locks the sources that came with it; unpicking it releases them.
  const follow = pkg => form.querySelectorAll(`input[name=source][data-package="${CSS.escape(pkg.value)}"]`).forEach(b => {
    b.checked = pkg.checked;
    b.disabled = pkg.checked;
    b.title = pkg.checked ? '고른 지식 패키지와 함께 지웁니다.' : '';
  });
  // Each group's header box selects all of it, and shows a partial selection as indeterminate.
  const sync = () => {
    form.querySelectorAll('[data-all]').forEach(head => {
      const boxes = form.querySelectorAll(`input[name=${head.dataset.all}]`);
      const on = [...boxes].filter(b => b.checked).length;
      head.checked = on > 0 && on === boxes.length;
      head.indeterminate = on > 0 && on < boxes.length;
    });
    const s = picked('source').length;
    const p = picked('package').length;
    const w = withPackage();
    document.getElementById('picked').textContent = s || p ? `지식 패키지 ${p}개${w ? `(가져온 소스 ${w}개 함께)` : ''}, 소스 ${s}개 선택` : '정리할 대상을 아래 목록에서 고르세요.';
    form.querySelectorAll('[data-action]').forEach(button => { button.disabled = !(s || p); });
  };
  form.querySelectorAll('[data-all]').forEach(head => head.addEventListener('change', () => {
    form.querySelectorAll(`input[name=${head.dataset.all}]`).forEach(b => {
      if (b.disabled) return;
      b.checked = head.checked;
      if (b.name === 'package') follow(b);
    });
    sync();
  }));
  form.querySelectorAll('input[name=package]').forEach(b => b.addEventListener('change', () => { follow(b); sync(); }));
  form.querySelectorAll('input[name=source]').forEach(b => b.addEventListener('change', sync));
  form.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', () => confirmRemoval(picked('source'), picked('package'))));
  sync();
}

// When a cleanup run (or a follow-up that continues it) finishes, the lists are drawn again from the store, with the
// job kept under them. Runs already handled are skipped, so drawing the job again does not loop.
function removalDone(rootId) {
  const handled = new Set();
  const onDone = async done => {
    if (handled.has(done.id)) return;
    handled.add(done.id);
    if (done.status !== 'done' || !location.hash.startsWith('#/remove')) return;
    await pageRemove();
    const out = document.getElementById('out');
    if (!out) return;
    await renderChain(out, rootId, { onDone });
    followRun(out);
  };
  return onDone;
}

async function confirmRemoval(sources, packages) {
  const panel = document.getElementById('confirm');
  if (!sources.length && !packages.length) { panel.innerHTML = errorBox('empty_selection'); return; }
  panel.innerHTML = '<p class="sub">영향 범위를 세는 중입니다…</p>';
  let preview;
  try { preview = await api(`/api/removal?sources=${encodeURIComponent(sources.join(','))}&packages=${encodeURIComponent(packages.join(','))}`); }
  catch (e) { panel.innerHTML = errorBox(e); return; }
  const targets = [
    ...preview.sources.map(s => `<li>소스 <code>${esc(s.key)}</code> ${esc(s.title.replace(/^S\d+\s*[—-]\s*/, ''))} ${stateChip(s.state)}</li>`),
    ...preview.packages.map(b => `<li>지식 패키지 <strong>${esc(b.project)}</strong> <span class="hint">${esc(b.repository)} ${esc(b.package)}</span></li>`),
  ];
  const rows = [
    ['영향 받는 토픽', `${preview.topics}개`],
    ['지울 claim (고른 대상에만 기대거나 고른 패키지에서 온 토픽에 있음)', `${preview.claims_only}개`],
    ['남길 claim (패키지 밖 토픽에서 다른 소스도 근거로 둠)', `${preview.claims_shared}개`],
    ['모든 claim이 고른 대상에만 기댄 토픽 (토픽째 지울 수 있음)', `${preview.topics_emptied}개`],
  ];
  if (preview.packages.length) rows.push(['함께 정리할 가져온 소스 기록', `${preview.imported_sources}개`]);
  panel.innerHTML = `<div class="panel confirm"><h2 style="margin-top:0">삭제 확인</h2><p>${esc(REMOVE_NOTES.slice(0, 3).join(' '))}</p>
    <ul>${targets.join('')}</ul>
    <table class="list pkg-info"><tbody>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</tbody></table>
    ${preview.topic_list.length ? `<details><summary>영향 받는 토픽 ${preview.topics}개 보기</summary><table class="list"><thead><tr><th>토픽</th><th>고른 대상에만 기댄 claim</th><th>남길 claim</th></tr></thead><tbody>${preview.topic_list.map(t => `<tr><td><a href="#/topic/${encodeURIComponent(t.key)}">${esc(t.title)}</a>${t.imported ? ' ' + chip(MARKS.imported) : ''}</td><td>${t.claims_only}</td><td>${t.claims_shared}</td></tr>`).join('')}</tbody></table></details>` : ''}
    <div class="notice warn">숫자는 노트에 적힌 근거 표시로 센 추정치이며, 실제 삭제는 스킬이 근거를 다시 읽고 판단해 결과를 보고합니다. ${esc(REMOVE_NOTES[3])} ${esc(REMOVE_NOTES[4])}</div>
    <div class="row" style="justify-content:flex-end"><button type="button" data-cancel>취소</button><button type="button" class="danger" data-go>삭제 실행</button></div></div>`;
  panel.querySelector('[data-cancel]').addEventListener('click', () => { panel.innerHTML = ''; });
  const go = panel.querySelector('[data-go]');
  go.addEventListener('click', async () => {
    go.disabled = true;
    const out = document.getElementById('out');
    try {
      const run = await api('/api/removal', { body: { action: 'delete', sources, packages } });
      refreshActive();
      panel.innerHTML = '';
      await renderChain(out, rootOf(run), { onDone: removalDone(rootOf(run)) });
      followRun(out);
    } catch (e) { panel.insertAdjacentHTML('beforeend', errorBox(e)); go.disabled = false; }
  });
}

// ---- Slack: the optional dougle-bot, saved destinations, sending ask results ------
// Every bot action runs one `dougle-bot` subcommand on the server. Tokens are never asked for here: the page only
// shows the terminal commands for the Keychain.
const CHECK_LABEL = {
  config: '설정', macos: 'macOS', apple_silicon: 'Apple Silicon', channels: '채널', engine: 'Claude 명령',
  bot_token: '봇 토큰(xoxb)', app_token: '앱 토큰(xapp)', slack_connection: 'Slack 연결', skill_execution: '스킬 실행',
  workspace: '워크스페이스',
};
const CHECK_VALUE = {
  ok: ['ok', '정상'], present: ['ok', '등록됨'], found: ['ok', '찾음'], read_verified: ['ok', '채널 읽기 확인'],
  missing: ['bad', '없음'], none: ['bad', '없음'], unsupported: ['bad', '지원 안 함'], not_checked: ['', '확인 안 함(온라인 점검에서 확인)'],
  checked_on_start: ['', '시작할 때 확인'], keychain_access_failed: ['bad', '키체인 접근 실패'], wrong_token_type: ['bad', '토큰 종류가 다름'],
  keychain_unavailable: ['bad', '키체인 사용 불가'], macos_keychain_required: ['bad', 'macOS 키체인 필요'],
};
const CONNECTION_LABEL = { connected: '연결됨', failed: '실패', 'needs-auth': '로그인 필요', pending: '미확인(대기)', disabled: '꺼짐', unknown: '알 수 없음' };
const KEYCHAIN_COMMANDS = [
  'security add-generic-password -U -a dougle-bot -s dougle-bot.slack-bot-token -w',
  'security add-generic-password -U -a dougle-bot -s dougle-bot.slack-app-token -w',
];
const START_WAIT_SECONDS = 110;

function checksTable(checks) {
  const rows = Object.entries(checks || {}).map(([k, v]) => {
    const [cls, label] = CHECK_VALUE[v] || ['', v];
    return `<tr><th>${esc(CHECK_LABEL[k] || k)}</th><td><span class="chip ${cls}">${esc(label)}</span></td></tr>`;
  });
  return rows.length ? `<table class="list pkg-info"><tbody>${rows.join('')}</tbody></table>` : '';
}
function botStateChip(s) {
  if (s.configured === false) return '<span class="chip warn">설정 전</span>';
  if (s.healthy) return '<span class="chip ok">실행 중 · Slack 연결됨</span>';
  if (s.state === 'checking' || s.state === 'starting') return `<span class="chip warn">${runningIcon()} 시작 점검 중</span>`;
  if (s.state === 'blocked') return '<span class="chip bad">시작하지 못함</span>';
  if (s.running) return '<span class="chip warn">실행 중 · 연결 확인 필요</span>';
  return '<span class="chip">중지됨</span>';
}
function tokenGuideHtml(commands) {
  return `<div class="notice warn">이 화면에서는 토큰을 받지 않습니다. <strong>Mac 터미널</strong>에서 아래 명령을 실행하고, macOS 가 묻는 보이지 않는 입력창에 xoxb 봇 토큰과 xapp 앱 토큰을 각각 직접 입력해 주세요. 토큰을 명령 뒤에 붙이거나 대화창·이 화면에 붙여 넣지 마세요.</div>
    <pre>${esc((commands && commands.length ? commands : KEYCHAIN_COMMANDS).join('\n'))}</pre>
    <p class="hint">다시 등록할 때는 설치한 dougle-bot 스킬 폴더의 <code>scripts/bot.sh secrets set bot</code> (또는 <code>app</code>)을 터미널에서 실행하면 토큰 종류까지 확인합니다. 등록한 뒤 이 화면에서 "점검"을 누르면 등록 여부를 보여 줍니다.</p>`;
}

async function pageBot() {
  setView('<h1>Slack</h1><p class="sub">불러오는 중입니다…</p>');
  let data, dests;
  try { [data, dests] = await Promise.all([api('/api/bot'), api('/api/slack/destinations')]); }
  catch (e) { return setView('<h1>Slack</h1>' + errorBox(e)); }
  const schedules = data.schedules || [];
  setView(`<h1 id="slack-page">Slack</h1><p class="sub">더글 Slack 봇을 시작·중지하고 점검합니다. 질문하기 결과를 보낼 Slack 대상도 여기서 관리합니다. 모든 동작은 이 PC의 <code>dougle-bot</code> 명령으로 실행합니다.</p>
    <div class="panel" id="bot-panel"></div>
    <div id="slack-connector"></div>
    <div class="panel"><h2 style="margin-top:0">문의 채널 모니터링 (dougle-schedule)</h2>
    ${schedules.length ? `<table class="list"><thead><tr><th>ID</th><th>채널</th><th>상태</th><th>문의</th><th>마지막 성공 확인</th></tr></thead><tbody>${schedules.map(s => `<tr><td>${esc(s.id)}</td><td>${esc(s.channel)}</td><td>${esc(s.status)}</td><td>${Object.entries(s.inquiries).map(([k, v]) => `<span class="chip ${k === 'awaiting_approval' ? 'warn' : ''}">${esc(k)} ${v}</span>`).join(' ')}</td><td class="nowrap">${esc(s.last_success)}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">등록된 모니터링이 없습니다.</p>'}</div>
    <div class="panel" id="dest-panel"></div>`);
  drawBot(data);
  drawDestinations(dests);
  slackConnectorNotice();
}

// Monitoring and the bot's Slack thread reads go through the Claude CLI's Slack connector. The page checks it
// when opened and asks to connect only when it is not connected.
async function slackConnectorNotice() {
  const box = document.getElementById('slack-connector');
  if (!box) return;
  let state;
  try { ({ state } = await api('/api/slack/connector')); } catch (_) { return; }
  if (state === 'ok' || state === 'unknown') { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="notice warn">Claude CLI 의 Slack 연결(claude.ai Slack 커넥터)이 ${state === 'not_logged_in' ? '로그인되지 않았습니다' : '없습니다'}. 문의 채널 모니터링과, 봇이 답변할 때 Slack 스레드를 읽는 데 필요합니다. Claude Code 에서 <code>/mcp</code> 로 Slack 을 연결한 뒤 <button type="button" class="mini" data-connector-recheck>다시 확인</button> 을 눌러 주세요.</div>`;
  box.querySelector('[data-connector-recheck]').addEventListener('click', slackConnectorNotice);
}

// The bot panel: state, settings and actions. `note` is the message of the last action, kept across redraws.
let botNote = '';
async function refreshBot(note) {
  if (note !== undefined) botNote = note;
  try { drawBot(await api('/api/bot')); } catch (e) { botNote = errorBox(e); drawBot(null); }
}
function drawBot(data) {
  const panel = document.getElementById('bot-panel');
  if (!panel) return;
  const head = '<h2 style="margin-top:0">dougle-bot</h2>';
  const note = `<div id="bot-note">${botNote}</div>`;
  if (!data) { panel.innerHTML = head + note; return; }
  const b = data.bot;
  // The GUI finds the bot runner of the same plugin; a runtime it has not prepared yet reports runtime_installed false.
  if (!b.installed || (b.status && b.status.runtime_installed === false)) {
    panel.innerHTML = `${head}<p>Slack 봇 실행 환경이 아직 없습니다. Claude Code 에서 <code>/dougle:dougle-bot</code> 을 실행하면 실행 환경 준비, Slack 앱 토큰 등록(터미널에서 키체인으로), 채널 등록을 차례로 안내합니다. 준비한 뒤 아래 버튼을 눌러 주세요.</p>${note}<div class="row"><button type="button" data-bot="refresh">다시 확인</button></div>`;
    panel.querySelector('[data-bot=refresh]').addEventListener('click', () => refreshBot(''));
    return;
  }
  if (b.error) {
    panel.innerHTML = `${head}<div class="notice bad">상태를 읽지 못했습니다. ${esc(message(b.error))}</div>${note}<div class="row"><button type="button" data-bot="refresh">다시 확인</button></div>`;
    panel.querySelector('[data-bot=refresh]').addEventListener('click', () => refreshBot(''));
    return;
  }
  const s = b.status;
  if (s.configured === false) return drawBotSetup(panel, head, note);
  const doctor = data.doctor;
  const startup = s.startup;
  const optional = startup && startup.phase === 'optional_connections' && !s.running;
  const activity = new Map((s.recent_activity || []).map(a => [a.inquiry_id, a]));
  const active = (s.active_inquiries || []).slice(0, 5).map(q => {
    const a = activity.get(q.id);
    return `<li>문의 #${esc(q.id)} · ${esc(q.status)}${a ? ` · ${esc(a.label)} (관측 ${esc(a.observed_clock)})` : ''}</li>`;
  }).join('');
  const failures = (s.recent_inquiry_failures || []).length;
  const tokens = doctor && doctor.checks ? ['bot_token', 'app_token'].map(k => {
    const [cls, label] = CHECK_VALUE[doctor.checks[k]] || ['', doctor.checks[k] || '확인 안 함'];
    return `<span class="chip ${cls}">${esc(CHECK_LABEL[k])} ${esc(label)}</span>`;
  }).join(' ') : '<span class="hint">"점검"을 누르면 키체인에 등록됐는지 보여 줍니다.</span>';
  const review = s.reply_mode === 'review';
  const rows = [
    ['상태', `${botStateChip(s)}${s.version ? ` <span class="chip">v${esc(s.version)}</span>` : ''}${s.running_version && s.running_version !== s.version ? ` <span class="chip">실행 중 v${esc(s.running_version)}</span>` : ''}`],
    ['받는 채널', (s.channels || []).length ? s.channels.map(c => `<code>${esc(c)}</code>`).join(' ') : '<span class="chip bad">없음</span>'],
    ['내부 확인 담당자', s.approver ? `<code>${esc(s.approver)}</code>` : '-'],
    ['답변 방식', `${review ? '<span class="chip warn">검토 모드</span> 답변을 담당자가 승인한 뒤 게시' : '<span class="chip ok">자동 답변</span> 확인된 답변을 원래 스레드에 바로 게시'} <button type="button" class="mini" data-bot="mode">${review ? '자동 답변으로 바꾸기' : '검토 모드로 바꾸기'}</button>`],
    ['토큰', tokens],
  ];
  if (s.running) rows.push(['처리 중 문의', active ? `<ul>${active}</ul>` : '없음']);
  if (failures) rows.push(['최근 실패·확인 필요', `${failures}건 <span class="hint">아래 전체 상태에서 오류 코드를 볼 수 있습니다.</span>`]);
  if (s.heartbeat && s.running) rows.push(['마지막 신호', esc(new Date(s.heartbeat * 1000).toLocaleTimeString('ko-KR', { hour12: false }))]);
  panel.innerHTML = `${head}
    ${s.update_required ? '<div class="notice warn">새 버전 실행 환경이 준비됐지만 이전 버전이 실행 중입니다. 중지한 뒤 다시 시작해야 새 버전이 적용됩니다.</div>' : ''}
    ${startup && !s.healthy ? `<div class="notice ${s.state === 'blocked' ? 'bad' : 'warn'}">${esc(startup.message)}</div>` : ''}
    ${optional ? optionalHtml(startup) : ''}
    <table class="list pkg-info"><tbody>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`).join('')}</tbody></table>
    <div class="row actions" style="margin-top:10px;flex-wrap:wrap">
      <button type="button" class="primary" data-bot="start"${s.running ? ' disabled' : ''}>시작</button>
      <button type="button" class="danger" data-bot="stop"${s.running ? '' : ' disabled'}>중지</button>
      <button type="button" data-bot="doctor">점검</button>
      <label class="hint" style="display:inline-flex;gap:4px;align-items:center"><input type="checkbox" id="doctor-online"> 온라인(Slack 채널 읽기까지)</label>
      <button type="button" data-bot="refresh">상태 새로 고침</button>
    </div>
    ${note}
    ${doctor ? `<details${doctor.checks && Object.values(doctor.checks).some(v => (CHECK_VALUE[v] || [])[0] === 'bad') ? ' open' : ''}><summary>마지막 점검 결과 (${doctor.online ? '온라인' : '로컬'}, ${esc(new Date(doctor.at * 1000).toLocaleTimeString('ko-KR', { hour12: false }))})</summary>${checksTable(doctor.checks)}</details>` : ''}
    <form class="row" id="channel-add" style="margin-top:12px;flex-wrap:wrap"><input type="text" name="channel" placeholder="채널 URL 또는 ID (C… / G…)" autocomplete="off" style="flex:1 1 200px;min-width:0"><button>채널 추가</button></form>
    <details id="token-guide"><summary>토큰 등록 안내 (터미널에서 직접 입력)</summary><div class="guide-body"><p class="hint">불러오는 중입니다…</p></div></details>
    <details><summary>전체 상태 (JSON)</summary><pre>${esc(JSON.stringify(s, null, 2))}</pre></details>`;
  bindBot(panel, s, startup);
}
function optionalHtml(startup) {
  const list = startup.connections === null ? '<li>이번 Claude 실행이 연결 상태를 보고하지 않았습니다(미확인).</li>'
    : (startup.connections || []).map(c => `<li><code>${esc(c.name)}</code> ${esc(CONNECTION_LABEL[c.status] || c.status)}</li>`).join('');
  return `<div class="panel confirm"><strong>확인이 필요한 자료 연결</strong><ul>${list}</ul>
    <p class="hint">${esc(startup.scope || '')} "미확인(대기)"은 실패가 확인된 것이 아니라 아직 확인되지 않은 상태입니다.</p>
    <div class="row"><button type="button" data-bot="repair">연결 복구 후 시작</button><button type="button" data-bot="unverified">미확인 연결을 둔 채 시작</button></div>
    <div id="repair-guide"></div></div>`;
}
function bindBot(panel, s, startup) {
  const on = (name, fn) => panel.querySelectorAll(`[data-bot="${name}"]`).forEach(b => b.addEventListener('click', fn));
  on('refresh', () => refreshBot(''));
  on('start', () => botStart(false));
  on('unverified', () => {
    if (confirm('미확인 자료 연결을 둔 채 이번 한 번만 시작할까요? 그 연결이 필요한 질문은 개발자 확인으로 넘어갈 수 있습니다. 이 선택은 다음 시작에 남지 않습니다.')) botStart(true);
  });
  on('repair', () => {
    panel.querySelector('#repair-guide').innerHTML = '<p class="hint">봇이 쓰는 Claude 명령과 작업 폴더에서 Claude 를 열어 <code>/mcp</code>로 표시된 연결을 복구하거나, 해당 서비스의 기존 로그인 화면에서 다시 로그인해 주세요. 복구한 뒤 "시작"을 누르면 처음부터 다시 점검합니다.</p>';
  });
  on('stop', async () => {
    if (!confirm('봇을 중지할까요?\n진행 중인 문의 처리를 마무리하며 종료합니다. 이미 Slack 에 보낸 요청은 되돌리지 않습니다.\n중지된 동안 올라온 새 멘션은 다시 시작해도 가져오지 않습니다. 설정·토큰·기록은 그대로 둡니다.')) return;
    await botAction('stop', {}, r => r.result.state === 'stopped' ? '<div class="notice ok">중지했습니다.</div>'
      : '<div class="notice warn">진행 중 작업을 마무리하는 중입니다. 잠시 뒤 상태를 다시 확인해 주세요.</div>');
  });
  on('doctor', () => {
    const online = panel.querySelector('#doctor-online').checked;
    botAction('doctor', { online }, () => `<div class="notice ok">점검을 마쳤습니다. 아래 결과를 확인해 주세요.${online ? '' : ' Slack 채널 읽기까지 보려면 "온라인"을 켜고 다시 점검해 주세요.'} 점검은 AI 를 실행하거나 Slack 에 글을 쓰지 않습니다.</div>`);
  });
  on('mode', () => {
    const to = s.reply_mode === 'review' ? 'automatic' : 'review';
    const text = to === 'review'
      ? '검토 모드로 바꿀까요? 다음 시작부터 답변은 담당자가 DM 카드에서 승인한 뒤에만 게시됩니다.'
      : '자동 답변으로 바꿀까요? 다음 시작부터 확인된 답변을 원래 스레드에 바로 게시합니다. 이미 승인 대기 중인 답변은 자동으로 게시하지 않습니다.';
    if (confirm(text)) changeWithStop('reply-mode', { mode: to }, s.running);
  });
  const form = panel.querySelector('#channel-add');
  form.addEventListener('submit', ev => {
    ev.preventDefault();
    const channel = form.channel.value.trim();
    if (channel) changeWithStop('channel', { channel }, s.running);
  });
  const guide = panel.querySelector('#token-guide');
  guide.addEventListener('toggle', async () => {
    if (!guide.open || guide.dataset.loaded) return;
    guide.dataset.loaded = '1';
    let commands = null;
    try { commands = (await api('/api/bot/secrets-guide')).commands; } catch (_) { /* the fixed commands below */ }
    guide.querySelector('.guide-body').innerHTML = tokenGuideHtml(commands);
  });
}
// Runs one action with the buttons disabled; `done` turns the result into the message shown above the panel's details.
async function botAction(name, body, done) {
  const panel = document.getElementById('bot-panel');
  panel.querySelectorAll('button').forEach(b => { b.disabled = true; });
  const note = panel.querySelector('#bot-note');
  if (note) note.innerHTML = `<p class="hint">${runningIcon()} 실행 중입니다…</p>`;
  try { const r = await api(`/api/bot/${name}`, { body }); await refreshBot(done(r)); return r; }
  catch (e) { await refreshBot(errorBox(e)); return null; }
}
// Channel and reply mode changes need a stopped bot; the person decides whether to stop it now.
async function changeWithStop(name, body, running) {
  const what = name === 'channel' ? '채널 추가' : '답변 방식 변경';
  const ok = r => {
    const stopped = r.stopped ? ' 적용하려고 봇을 중지했습니다. 준비되면 "시작"을 눌러 주세요.' : '';
    return name === 'channel'
      ? `<div class="notice ok">채널을 추가했습니다.${stopped} 그 채널에서 <code>/invite @dougle</code> 을 실행한 뒤 "온라인" 점검으로 읽기 권한을 확인해 주세요. 기존 키체인 토큰을 그대로 씁니다.</div>`
      : `<div class="notice ok">답변 방식을 바꿨습니다. 다음 시작부터 적용됩니다.${stopped}</div>`;
  };
  if (!running) return botAction(name, body, ok);
  if (!confirm(`봇이 실행 중입니다. ${what}은 봇이 멈춰 있을 때만 할 수 있습니다.\n지금 중지하고 진행할까요? 진행 중인 문의 처리는 마무리하며 종료하고, 다시 시작은 직접 눌러야 합니다.`)) return;
  return botAction(name, { ...body, stop_first: true }, ok);
}
// Start, then follow the startup checks for up to START_WAIT_SECONDS, as the bot skill does.
async function botStart(allowUnverified) {
  const r = await botAction('start', { allow_unverified: allowUnverified }, () => `<p class="hint">${runningIcon()} 시작 점검 중입니다…</p>`);
  if (!r) return;
  const res = r.result || {};
  if (res.started === false && res.checks) {
    return refreshBot(`<div class="notice bad">시작 전 점검을 통과하지 못했습니다. 아래 항목을 고친 뒤 다시 시작해 주세요.</div>${checksTable(res.checks)}${res.checks.bot_token !== 'present' || res.checks.app_token !== 'present' ? tokenGuideHtml(null) : ''}`);
  }
  const begin = Date.now();
  for (;;) {
    let data;
    try { data = await api('/api/bot'); } catch (e) { return refreshBot(errorBox(e)); }
    const s = (data.bot && data.bot.status) || {};
    const elapsed = Math.round((Date.now() - begin) / 1000);
    if (s.healthy && !s.update_required) return refreshBot('<div class="notice ok">시작했습니다. 등록한 채널의 새 멘션을 받습니다. 기본은 자동 답변이며, 검토 모드로 설정했다면 담당자 승인 뒤 게시합니다.</div>');
    if (s.healthy && s.update_required) return refreshBot('<div class="notice warn">이전 버전이 실행 중입니다. 새 버전을 쓰려면 중지 후 다시 시작해 주세요.</div>');
    if (!s.running && (s.state === 'blocked' || s.state === 'stopped')) return refreshBot('');
    if (elapsed >= START_WAIT_SECONDS) return refreshBot('<div class="notice warn">아직 시작 점검 중입니다. 잠시 뒤 "상태 새로 고침"으로 확인해 주세요. 점검이 끝나기 전에는 시작이 완료된 것이 아닙니다.</div>');
    botNote = `<p class="hint">${runningIcon()} ${esc((s.startup && s.startup.message) || '시작 점검 중입니다.')} (${elapsed}초 경과, 최대 ${START_WAIT_SECONDS}초 확인)</p>`;
    drawBot(data);
    await new Promise(done => setTimeout(done, 2000));
    if (!document.getElementById('bot-panel')) return;
  }
}
function drawBotSetup(panel, head, note) {
  panel.innerHTML = `${head}<p>처음 한 번 설정합니다. 토큰은 여기서 받지 않습니다. 아래 값은 비밀이 아닌 설정이며 <code>dougle-bot setup</code> 으로 저장합니다. 설정만으로 봇을 시작하지 않습니다.</p>
    <form id="bot-setup" class="panel">
      <label>내부 확인 담당자 Slack 사용자 ID (U…)</label><input type="text" name="approver" placeholder="U0123ABCD" autocomplete="off">
      <label>받을 채널 URL 또는 ID (한 줄에 하나)</label><textarea name="channels" placeholder="https://회사.slack.com/archives/C0123ABCD"></textarea>
      <label>평소 쓰는 Claude 실행 명령</label><input type="text" name="claude" value="claude" autocomplete="off">
      <p class="hint">채널마다 <code>/invite @dougle</code> 로 봇을 초대해야 합니다. 비공개 채널도 같습니다.</p>
      <div class="row" style="justify-content:flex-end"><button class="primary">설정 저장</button></div>
    </form>
    ${note}
    <details open><summary>토큰 등록 안내 (터미널에서 직접 입력)</summary>${tokenGuideHtml(null)}</details>`;
  const form = panel.querySelector('#bot-setup');
  form.addEventListener('submit', ev => {
    ev.preventDefault();
    const channels = form.channels.value.split(/[\s,]+/).filter(Boolean);
    botAction('setup', { approver: form.approver.value.trim(), channels, claude: form.claude.value.trim() },
      () => '<div class="notice ok">설정을 저장했습니다. 토큰을 등록했다면 "점검"으로 확인한 뒤 "시작"을 눌러 주세요.</div>');
  });
}

// ---- saved Slack destinations for ask results (stored in the GUI home) ------
// Three kinds to pick from instead of raw ID rules: my own DM, someone else's DM, or a channel.
const DEST_KINDS = {
  me: { label: '내 DM', type: 'user', self: true, target: '내 Slack 멤버 ID (U로 시작)', name: '' },
  user: { label: '다른 사람 DM', type: 'user', self: false, target: '그 사람의 Slack 멤버 ID (U로 시작)', name: '이름 (예: 김담당 DM)' },
  channel: { label: '채널', type: 'channel', self: false, target: '채널 링크 또는 채널 ID (C로 시작)', name: '이름 (예: #입고문의)' },
};
const destKind = d => d.type === 'channel' ? '채널' : d.self ? '내 DM' : 'DM';
// One input line of a kind; other people's DMs and channels can have several lines, added with "+ 더 추가".
const destRow = (k, v) => `<div class="row dest-row" style="margin:8px 0 0;flex-wrap:wrap"><span class="chip">${v.label}</span>
  ${v.name ? `<input type="text" data-name placeholder="${esc(v.name)}" maxlength="40" autocomplete="off" style="flex:1 1 160px;min-width:0">` : ''}
  <input type="text" data-target placeholder="${esc(v.target)}" autocomplete="off" style="flex:2 1 240px;min-width:0"><span class="chip warn" data-taken hidden>이미 등록됨</span></div>`;
// The ID a typed target is saved under: a channel link becomes its channel ID, as the server does.
const destId = (type, value) => {
  const v = value.trim();
  if (type !== 'channel') return v;
  const link = v.match(/\/archives\/([CG][A-Z0-9]+)/);
  return link ? link[1] : v.replace(/^#/, '');
};
function drawDestinations(state, note = '') {
  const panel = document.getElementById('dest-panel');
  if (!panel) return;
  const list = state.destinations || [];
  const hasMe = list.some(d => d.self);
  const first = hasMe ? 'channel' : 'me';
  panel.innerHTML = `<h2 style="margin-top:0">Slack으로 보낼 곳</h2>
    <p class="hint" title="목록은 이 PC 의 ~/.dougle-gui/slack-destinations.json 에 저장합니다.">질문하기 답변 아래 "Slack으로 보내기"를 누르면 여기서 고른 곳으로 내 Slack 연결(Claude 의 Slack 커넥터)로 내 계정이 보냅니다.</p>
    ${list.length ? `<table class="list dest-list"><tbody>${list.map(d => `<tr data-id="${esc(d.id)}">
      <td class="dest-name">${esc(d.name)}${state.default === d.id ? ' <span class="chip ok" title="보내기 창에서 처음 골라져 있는 곳입니다.">기본</span>' : ''}</td>
      <td class="nowrap"><span class="chip">${destKind(d)}</span> <code class="hint">${esc(d.target)}</code></td>
      <td class="nowrap" style="text-align:right">${state.default === d.id ? '' : '<button type="button" class="mini" data-dest="default">기본으로</button> '}<button type="button" class="mini" data-dest="rename">이름 바꾸기</button> <button type="button" class="mini danger" data-dest="remove">삭제</button></td></tr>`).join('')}</tbody></table>` : ''}
    <form id="dest-add" class="dest-add">
      <div class="row" style="margin:0;gap:6px;flex-wrap:wrap" aria-label="추가할 보낼 곳 종류">
        <span class="hint" style="margin-right:4px">${list.length ? '추가하기 (여러 개 고를 수 있음)' : '보낼 곳을 추가해 주세요 (여러 개 고를 수 있음)'}</span>
        ${Object.entries(DEST_KINDS).map(([k, v]) => {
          // My own DM is one destination; once saved it cannot be added again.
          const taken = k === 'me' && hasMe;
          return `<label class="pick seg${taken ? ' disabled' : ''}"${taken ? ' title="이미 등록돼 있습니다."' : ''}><input type="checkbox" name="kind" value="${k}"${k === first ? ' checked' : ''}${taken ? ' disabled' : ''}> ${v.label}${taken ? ' <span class="hint">등록됨</span>' : ''}</label>`;
        }).join('')}
      </div>
      ${Object.entries(DEST_KINDS).map(([k, v]) => `<div class="dest-kind" data-kind="${k}" hidden>
        <div class="dest-rows">${destRow(k, v)}</div>
        ${v.self ? '' : `<button type="button" class="mini" data-more="${k}" style="margin-top:6px">+ ${v.type === 'channel' ? '채널' : '사람'} 더 추가</button>`}
        <p class="hint" style="margin:4px 0 0">${v.type === 'channel' ? '내 계정이 들어가 있는 채널에만 보낼 수 있습니다. 채널 링크는 채널 이름 → "링크 복사"로 얻습니다.' : '멤버 ID는 Slack 프로필 → ⋮(더 보기) → "멤버 ID 복사"로 얻습니다.'}</p></div>`).join('')}
      <div class="row" style="justify-content:flex-end;margin:10px 0 0"><button class="primary">추가</button></div>
    </form>
    <div id="dest-note">${note}</div>`;
  const change = async body => {
    try { drawDestinations(await api('/api/slack/destinations', { body })); }
    catch (e) { drawDestinations(state, errorBox(e)); }
  };
  panel.querySelectorAll('[data-dest]').forEach(button => button.addEventListener('click', () => {
    const row = button.closest('tr');
    const id = row.dataset.id;
    const d = list.find(x => x.id === id);
    if (button.dataset.dest === 'default') return change({ action: 'default', id });
    if (button.dataset.dest === 'remove') { if (confirm(`보낼 곳 "${d.name}" 을 목록에서 지울까요? 이미 보낸 메시지는 그대로 남습니다.`)) change({ action: 'remove', id }); return; }
    const cell = row.querySelector('.dest-name');
    cell.innerHTML = `<form class="row" style="margin:0"><input type="text" name="name" value="${esc(d.name)}" maxlength="40"><button class="mini primary">저장</button><button type="button" class="mini" data-cancel>취소</button></form>`;
    const f = cell.querySelector('form');
    f.name.focus();
    f.querySelector('[data-cancel]').addEventListener('click', () => drawDestinations(state));
    f.addEventListener('submit', ev => { ev.preventDefault(); change({ action: 'rename', id, name: f.name.value }); });
  }));
  const form = panel.querySelector('#dest-add');
  const checked = () => [...form.querySelectorAll('input[name=kind]:checked')].map(i => i.value);
  // Each picked kind opens its own row, so several destinations go in with one 추가.
  // A line naming a DM or channel already in the list (or twice in the form) is marked and blocks 추가.
  const syncKinds = () => {
    const on = checked();
    form.querySelectorAll('.dest-kind').forEach(row => { row.hidden = !on.includes(row.dataset.kind); });
    const seen = new Set(list.map(d => `${d.type}:${d.target}`));
    let taken = 0;
    form.querySelectorAll('.dest-kind').forEach(block => {
      const type = DEST_KINDS[block.dataset.kind].type;
      block.querySelectorAll('.dest-row').forEach(row => {
        const id = destId(type, row.querySelector('[data-target]').value);
        const dup = !block.hidden && !!id && seen.has(`${type}:${id}`);
        if (id && !block.hidden) seen.add(`${type}:${id}`);
        row.querySelector('[data-taken]').hidden = !dup;
        taken += dup;
      });
    });
    form.querySelector('button.primary').disabled = !on.length || taken > 0;
  };
  form.addEventListener('input', syncKinds);
  form.querySelectorAll('input[name=kind]').forEach(box => box.addEventListener('change', syncKinds));
  form.querySelectorAll('[data-more]').forEach(button => button.addEventListener('click', () => {
    const k = button.dataset.more;
    const rows = form.querySelector(`.dest-kind[data-kind="${k}"] .dest-rows`);
    rows.insertAdjacentHTML('beforeend', destRow(k, DEST_KINDS[k]));
    rows.lastElementChild.querySelector('input').focus();
  }));
  syncKinds();
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const entries = [];
    const empty = [];
    for (const k of checked()) {
      const v = DEST_KINDS[k];
      const rows = [...form.querySelectorAll(`.dest-kind[data-kind="${k}"] .dest-row`)];
      // Blank extra lines are skipped; a kind with no ID at all is reported.
      const filled = rows.filter(row => row.querySelector('[data-target]').value.trim());
      if (!filled.length) { empty.push(v.label); continue; }
      for (const row of filled) {
        const target = row.querySelector('[data-target]').value.trim();
        const typed = v.name ? row.querySelector('[data-name]').value.trim() : '내 DM';
        entries.push({ k, target, body: { action: 'add', type: v.type, self: v.self, target,
          name: typed || (v.type === 'channel' ? `채널 ${target.split('/').pop()}` : `DM ${target}`) } });
      }
    }
    if (empty.length) return drawDestinations(state, errorBox(new Error(`${empty.join(', ')}의 ID를 넣어 주세요.`)));
    // Added one by one; a failure stops there, and what went in before it stays in the list.
    let latest = state;
    for (const entry of entries) {
      try { latest = await api('/api/slack/destinations', { body: entry.body }); }
      catch (e) { return drawDestinations(latest, errorBox(e)); }
    }
    drawDestinations(latest, `<div class="notice ok">보낼 곳 ${entries.length}개를 추가했습니다.</div>`);
  });
}

// ---- sending an ask result ---------------------------------------------------
// The preview is the exact text sent through the person's Slack connector, which takes standard Markdown; the
// sources list (with its [1] markers) can be left out.
const SOURCES_HEAD = /^\s*(?:#{1,6}\s*)?(?:\*\*|__)?\s*(출처|근거|참고 자료|Sources?|References?)\s*(?:\*\*|__)?\s*:?\s*$/i;
function withoutSources(text) {
  const lines = text.split('\n');
  const at = lines.findIndex(line => SOURCES_HEAD.test(line));
  const body = at === -1 ? lines : lines.slice(0, at);
  return body.join('\n').replace(/[ \t]?\[\d+(?:\s*[,–-]\s*\d+)*\](?!\()/g, '').replace(/\n{3,}/g, '\n\n').trim();
}
function sendLine(e) {
  const at = e.at ? new Date(e.at * 1000).toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  const d = e.destination || {};
  if (e.kind === 'slack_send_uncertain') {
    return `<div class="notice warn">⚠️ 전송 여부 확인 필요: ${esc(d.name || '')} · ${esc(at)}. Slack 에서 실제로 올라갔는지 확인해 주세요. 올라가지 않았다면 "다시 보내기"를 선택해 보낼 수 있습니다.</div>`;
  }
  return `<div class="sent-line">📤 보냄: <strong>${esc(d.name || '')}</strong> <span class="hint">${d.type === 'user' ? 'DM' : d.type === 'thread' ? '내 계정 스레드 답글' : '채널'} · ${esc(at)}${e.resend ? ' · 다시 보냄' : ''}${e.sources ? ' · 출처 포함' : ''}</span>${e.permalink ? ` <a href="${esc(e.permalink)}" target="_blank" rel="noopener noreferrer">Slack 에서 보기</a>` : ''}</div>`;
}
// Under a finished ask: what was sent where, and the button that opens the send panel.
function slackBar(container, runId, sends, answerText, refresh) {
  container.innerHTML = `${sends.map(sendLine).join('')}<div class="row" style="justify-content:flex-end;margin-top:6px"><button type="button" class="mini" data-slack-open>Slack으로 보내기</button></div><div class="slack-compose"></div>`;
  container.querySelector('[data-slack-open]').addEventListener('click', ev => {
    ev.target.disabled = true;
    openSendPanel(container.querySelector('.slack-compose'), runId, sends, answerText, refresh);
  });
}
// The message is written for the person who asked, the way the channel relay's DM is: Dougle rewrites the answer in
// the same conversation (plain-language rules, no internal sources, the original link first, the signature last).
// The answer as it is stays available. Several destinations can be picked; each gets its own send and record.
async function composeSlack(runId) {
  let run = await api(`/api/runs/${runId}/slack-compose`, { body: {} });
  while (run.status === 'running') {
    await new Promise(r => setTimeout(r, 1500));
    run = await api(`/api/runs/${run.id}`);
  }
  if (run.status !== 'done' || !run.result) throw new Error('compose_failed');
  return run.result.trim().replace(/^```[a-z]*\n?/, '').replace(/\n?```$/, '').trim();
}
// A thread reply sits under the question already, so the original link on the first line is left out.
const SLACK_LINK_LINE = /^<?https:\/\/[a-z0-9-]+\.slack\.com\/archives\/\S+>?$/;
function threadText(text) {
  const lines = text.trim().split('\n');
  if (lines.length > 1 && SLACK_LINK_LINE.test(lines[0].trim())) lines.shift();
  return lines.join('\n').trim();
}
async function waitRun(id) {
  let run = await api(`/api/runs/${id}`);
  while (run.status === 'running') { await new Promise(r => setTimeout(r, 1500)); run = await api(`/api/runs/${id}`); }
  return run;
}
async function openSendPanel(box, runId, sends, answerText, onClose) {
  let state;
  try { state = await api('/api/slack/destinations'); } catch (e) { box.innerHTML = errorBox(e); onClose(); return; }
  const list = state.destinations || [];
  box.innerHTML = `<div class="panel confirm slack-panel">
    <label style="margin-top:0">보낼 곳 (여러 곳 고를 수 있음)</label>
    ${list.length ? `<div class="row" style="margin:0;gap:6px;flex-wrap:wrap">${list.map(d => `<label class="pick seg"><input type="checkbox" name="dest" value="${esc(d.id)}"${d.id === state.default ? ' checked' : ''}> ${esc(d.name)}${d.name === destKind(d) ? '' : ` <span class="hint">${destKind(d)}</span>`}</label>`).join('')}</div>`
      : '<p class="hint" style="margin-top:0">저장한 보낼 곳이 없습니다. <a href="#/bot">Slack 화면</a> 맨 아래에서 추가하거나, 아래에 스레드 링크를 넣어 주세요.</p>'}
    <label class="pick" style="margin-top:12px"><input type="checkbox" name="use-thread"> 스레드에 답글 달기</label>
    <div data-thread-box hidden>
      <input type="text" name="thread" placeholder="Slack 메시지 링크 (예: https://….slack.com/archives/C…/p…)" autocomplete="off" style="margin-top:6px;width:100%">
      <p class="hint" style="margin-top:4px">그 스레드에 내 Slack 연결로 내 계정 답글을 답니다. 맨 앞의 원문 링크는 빼고, 링크 미리보기 없이 보냅니다. 끝에 Slack 이 "다음을 사용하여 보냄 Claude" 를 붙입니다.</p>
    </div>
    <label>보낼 내용</label>
    <div class="row" style="margin:0;gap:6px;flex-wrap:wrap" role="radiogroup">
      <label class="pick seg"><input type="radio" name="mode" value="compose" checked> 질문자용 답변으로 정리</label>
      <label class="pick seg"><input type="radio" name="mode" value="raw"> 답변 그대로</label>
      <label class="hint sources-row" data-sources-row hidden><input type="checkbox" name="sources"> 출처 목록 포함</label>
    </div>
    <p class="hint" data-mode-hint></p>
    <div class="row" style="margin:6px 0 0;gap:6px;flex-wrap:wrap" role="tablist">
      <button type="button" class="mini primary" data-view="edit" role="tab" aria-selected="true">편집</button>
      <button type="button" class="mini" data-view="preview" role="tab" aria-selected="false">Slack 미리보기</button>
      <button type="button" class="mini" data-copy style="margin-left:auto" title="서식이 입혀진 글로 복사합니다. Slack 입력창에 붙여 넣으면 굵게·목록·링크가 그대로 나옵니다.">Slack에 붙여 넣기용 복사</button>
    </div>
    <textarea name="text" rows="12"></textarea>
    <div class="slack-preview" data-preview hidden></div>
    <p class="hint" data-count></p>
    <div data-dup></div>
    <div data-warn></div>
    <div class="row" style="justify-content:flex-end"><span class="hint" data-target-hint style="margin-right:auto"></span><button type="button" data-cancel>취소</button><button type="button" class="primary" data-send>보내기</button></div>
    <div data-result></div></div>`;
  const panel = box.firstElementChild;
  const q = sel => panel.querySelector(sel);
  const text = q('[name=text]');
  const sourcesBox = q('[name=sources]');
  const picked = () => [...panel.querySelectorAll('input[name=dest]:checked')].map(i => list.find(d => d.id === i.value));
  const threadLink = () => (q('[name=use-thread]').checked ? q('[name=thread]').value.trim() : '');
  const mode = () => q('input[name=mode]:checked').value;
  let generated = '';
  let composed = null;
  let busy = false;
  const count = () => {
    const n = text.value.length;
    q('[data-count]').textContent = `${n.toLocaleString('ko-KR')}자${n > 5000 ? ' · Slack 메시지 하나는 5,000자까지라 보내지 못할 수 있습니다. 줄여 주세요.' : ''}`;
  };
  const ready = () => {
    const ack = q('[name=ack]');
    const resend = q('[name=resend]');
    const target = picked().length || threadLink();
    q('[data-send]').disabled = busy || !target || !text.value.trim() || (ack && !ack.checked) || (resend && !resend.checked);
    q('[data-send]').title = target ? '' : '보낼 곳을 고르거나 스레드 링크를 넣어 주세요.';
    q('[data-target-hint]').textContent = target ? '' : '보낼 곳을 고르거나 스레드 링크를 넣어 주세요.';
  };
  const fill = value => { generated = value; text.value = value; count(); ready(); };
  // Switching what to send replaces the text; edits are asked about first.
  const regenerate = async force => {
    if (!force && text.value !== generated && !confirm('편집한 내용을 버리고 다시 만들까요?')) return false;
    const raw = mode() === 'raw';
    q('[data-sources-row]').hidden = !raw;
    q('[data-mode-hint]').textContent = raw
      ? '질문하기 답변을 그대로 보냅니다. 채널에는 출처 목록을 빼는 것이 기본입니다.'
      : '질문한 사람이 읽기 쉽게 Dougle이 같은 대화에서 다시 정리합니다(존댓말, 내부 근거 제외, 원문 링크가 있으면 첫 줄, 마지막 줄 ✦ dougle). 채널 문의 DM 답변과 같은 방식입니다.';
    if (raw) { fill(sourcesBox.checked ? answerText.trim() : withoutSources(answerText)); return true; }
    if (composed !== null) { fill(composed); return true; }
    busy = true;
    text.value = '';
    text.placeholder = '정리하는 중입니다…';
    q('[data-count]').innerHTML = `${runningIcon()} Dougle이 질문자용 답변으로 정리하는 중입니다.`;
    ready();
    try { composed = await composeSlack(runId); busy = false; fill(composed); }
    catch (e) { busy = false; text.placeholder = ''; q('[data-count]').innerHTML = errorBox(e) + '<p class="hint">"답변 그대로"를 골라 보낼 수 있습니다.</p>'; ready(); }
    return true;
  };
  const sync = () => {
    const ds = picked();
    const sentTo = ds.filter(d => sends.some(e => (e.destination || {}).id === d.id));
    q('[data-dup]').innerHTML = sentTo.length ? `<div class="notice warn">이미 보낸 기록이 있는 곳이 있습니다: ${sentTo.map(d => esc(d.name)).join(', ')}. 다시 보내면 Slack 에 한 번 더 게시됩니다.
      <label style="display:flex;gap:6px;align-items:center;margin-top:6px"><input type="checkbox" name="resend"> 그래도 다시 보내기</label></div>` : '';
    const others = ds.filter(d => !(d.type === 'user' && d.self));
    if (threadLink()) others.push({ name: '스레드' });
    q('[data-warn]').innerHTML = others.length ? `<div class="notice bad">이 답변에는 회사 내부 자료(코드, 문서, DB 조회 결과 등)가 들어 있을 수 있습니다. 더글은 자동으로 가리지 않습니다. 보내기 전에 내용을 확인해 주세요. 게시 책임은 보내는 사람에게 있습니다.
      <label style="display:flex;gap:6px;align-items:center;margin-top:6px"><input type="checkbox" name="ack"> 내용을 확인했고, ${others.map(d => esc(d.name)).join(', ')}에 보내도 되는 내용입니다</label></div>` : '';
    panel.querySelectorAll('[name=resend], [name=ack]').forEach(c => c.addEventListener('change', ready));
    ready();
  };
  panel.querySelectorAll('input[name=dest]').forEach(c => c.addEventListener('change', sync));
  q('[name=thread]').addEventListener('input', sync);
  q('[name=use-thread]').addEventListener('change', () => {
    q('[data-thread-box]').hidden = !q('[name=use-thread]').checked;
    if (q('[name=use-thread]').checked) q('[name=thread]').focus();
    sync();
  });
  panel.querySelectorAll('input[name=mode]').forEach(r => r.addEventListener('change', async () => {
    if (!(await regenerate(false))) panel.querySelector(`input[name=mode][value=${r.value === 'raw' ? 'compose' : 'raw'}]`).checked = true;
  }));
  sourcesBox.addEventListener('change', async () => { if (!(await regenerate(false))) sourcesBox.checked = !sourcesBox.checked; });
  text.addEventListener('input', () => { count(); ready(); });
  // The preview draws the text the way Slack shows a message sent from the connector (Markdown turned into Slack's
  // formatting, the sender line and the "다음을 사용하여 보냄" footer), so the result can be checked before sending.
  const drawPreview = () => {
    const body = text.value.trim();
    const thread = threadLink() && threadText(body) !== body
      ? '<p class="hint" style="margin:0 0 8px">스레드 답글에는 첫 줄의 원문 링크를 빼고 보냅니다.</p>' : '';
    q('[data-preview]').innerHTML = `${thread}<div class="slack-msg"><div class="slack-avatar" aria-hidden="true">나</div><div class="slack-body">
      <div class="slack-head"><b>내 계정</b> <span class="hint">지금</span></div>
      <div class="slack-text">${body ? markdown(body) : '<p class="hint">보낼 내용이 없습니다.</p>'}</div>
      <div class="slack-foot">다음을 사용하여 보냄 <b>Claude</b></div></div></div>`;
  };
  panel.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => {
    const preview = b.dataset.view === 'preview';
    if (preview) drawPreview();
    text.hidden = preview;
    q('[data-preview]').hidden = !preview;
    panel.querySelectorAll('[data-view]').forEach(x => {
      const on = x === b;
      x.classList.toggle('primary', on);
      x.setAttribute('aria-selected', String(on));
    });
  }));
  // Copied as rich text (with plain text beside it), so pasting into Slack keeps bold, lists and links.
  q('[data-copy]').addEventListener('click', async () => {
    const button = q('[data-copy]');
    const body = text.value.trim();
    try {
      if (window.ClipboardItem && navigator.clipboard.write) {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([`<meta charset="utf-8">${markdown(body)}`], { type: 'text/html' }),
          'text/plain': new Blob([body], { type: 'text/plain' }) })]);
      } else {
        await navigator.clipboard.writeText(body);
      }
      button.textContent = '복사했습니다';
    } catch (_) { button.textContent = '복사하지 못했습니다'; }
    setTimeout(() => { button.textContent = 'Slack에 붙여 넣기용 복사'; }, 2000);
  });
  q('[data-cancel]').addEventListener('click', () => { box.innerHTML = ''; onClose(); });
  q('[data-send]').addEventListener('click', async () => {
    const button = q('[data-send]');
    busy = true;
    ready();
    const resend = q('[name=resend]');
    const results = [];
    // Every picked place goes in one send run of the same conversation; each target's outcome is then read from the
    // records the server adds to this answer.
    const targets = picked();
    button.innerHTML = `${runningIcon()} 보내는 중…`;
    try {
      const sending = await api(`/api/runs/${runId}/slack-send`, { body: {
        destinations: targets.map(d => d.id), text: text.value,
        thread_link: threadLink() || undefined, thread_text: threadLink() ? threadText(text.value) : undefined,
        resend: !!(resend && resend.checked) } });
      await waitRun(sending.id);
      const mine = e => (e.delivery_id || '').startsWith(`mcp-${sending.id}-`);
      let records = [];
      for (let i = 0; i < 20 && records.length < targets.length + (threadLink() ? 1 : 0); i++) {
        records = ((await api(`/api/runs/${runId}`)).sends || []).filter(mine);
        if (records.length < targets.length + (threadLink() ? 1 : 0)) await new Promise(r => setTimeout(r, 500));
      }
      records.forEach(e => results.push(e.kind === 'slack_send'
        ? { d: e.destination || {}, ok: true }
        : { d: e.destination || {}, ok: false, e: new Error('send_failed') }));
      if (!records.length) results.push({ d: { name: '보내기' }, ok: false, e: new Error('send_failed') });
    } catch (e) { results.push({ d: { name: '보내기' }, ok: false, e }); }
    busy = false;
    button.textContent = '보내기';
    const failed = results.filter(r => !r.ok);
    if (!failed.length) { box.innerHTML = ''; onClose(true); return; }
    ready();
    q('[data-result]').innerHTML = failed.map(({ d, e }) => {
      const code = e.message || String(e);
      return `<p><strong>${esc(d.name)}</strong></p>${errorBox(e)}${e.needed ? `<p class="hint">필요한 권한: <code>${esc(e.needed)}</code></p>` : ''}${code === 'send_failed' ? '<p class="hint">작업 기록에 "전송 여부 확인 필요"로 남습니다. Slack 에서 실제로 올라갔는지 확인해 주세요.</p>' : ''}`;
    }).join('') + (results.some(r => r.ok) ? `<p class="hint">보낸 곳: ${results.filter(r => r.ok).map(r => esc(r.d.name)).join(', ')}. 취소를 누르면 보낸 기록이 보입니다.</p>` : '');
  });
  sync();
  regenerate(true);
}

const runsSignature = runs => runs.map(r => `${r.id}:${r.status}:${r.pending_approvals || 0}:${r.pending_questions || 0}`).join(',');

// The run list's kind filter and page; kept while the page redraws on new runs, reset when the GUI reloads.
const RUNS_PAGE_SIZE = 20;
const runsView = { kind: 'all', page: 0 };

async function pageRuns() {
  if (!document.getElementById('runs-page')) setView('<h1>작업 기록</h1><p class="sub">불러오는 중입니다…</p>');
  let runs;
  try { runs = await api('/api/runs'); } catch (e) { return setView('<h1>작업 기록</h1>' + errorBox(e)); }
  const seen = runsSignature(runs);
  // One row per job: a publish confirmation and follow-up instructions go with the run they continue, and the row
  // shows the job's latest state.
  // A confirmation whose preparation was already dropped from the list is a row of its own.
  const ids = new Set(runs.map(r => r.id));
  const jobOf = r => ids.has(rootOf(r)) ? rootOf(r) : r.id;
  const roots = runs.filter(r => jobOf(r) === r.id);
  const chainOf = r => runs.filter(x => jobOf(x) === r.id).sort((a, b) => b.created - a.created);
  const when = s => new Date(s * 1000).toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  // Tools that could not run (denied card, blocked during preparation, outside the allow list) need a look.
  const notes = roots.map(r => {
    const denied = chainOf(r).reduce((n, x) => n + (x.denials || []).length, 0);
    return denied ? `<span class="nowrap" title="작업 상세의 '실행하지 못한 도구' 목록을 확인해 주세요.">실행 못 한 도구 ${denied}</span>` : '';
  });
  const noted = notes.some(Boolean);
  // Filter by the job's kind, then show one page of it; a page past the end (after a filter change) goes to the last.
  const kinds = Object.keys(KIND_LABEL).filter(k => roots.some(r => r.kind === k));
  if (runsView.kind !== 'all' && !kinds.includes(runsView.kind)) runsView.kind = 'all';
  const shown = roots.map((r, i) => [r, i]).filter(([r]) => runsView.kind === 'all' || r.kind === runsView.kind);
  const pages = Math.max(1, Math.ceil(shown.length / RUNS_PAGE_SIZE));
  runsView.page = Math.min(runsView.page, pages - 1);
  const pageRows = shown.slice(runsView.page * RUNS_PAGE_SIZE, (runsView.page + 1) * RUNS_PAGE_SIZE);
  const filter = roots.length ? `<div class="row runs-filter" style="margin:0 0 12px;gap:6px;flex-wrap:wrap" role="radiogroup" aria-label="종류">
      ${[['all', '전체', roots.length], ...kinds.map(k => [k, KIND_LABEL[k], roots.filter(r => r.kind === k).length])].map(([k, label, n]) =>
        `<label class="pick seg"><input type="radio" name="runs-kind" value="${k}"${runsView.kind === k ? ' checked' : ''}> ${esc(label)} <span class="hint">${n}</span></label>`).join('')}</div>` : '';
  const pager = pages > 1 ? `<div class="row pager" style="justify-content:center;gap:6px;margin-top:12px">
      <button type="button" class="mini" data-page="${runsView.page - 1}"${runsView.page === 0 ? ' disabled' : ''}>이전</button>
      ${Array.from({ length: pages }, (_, n) => `<button type="button" class="mini${n === runsView.page ? ' primary' : ''}" data-page="${n}"${n === runsView.page ? ' aria-current="page"' : ''}>${n + 1}</button>`).join('')}
      <button type="button" class="mini" data-page="${runsView.page + 1}"${runsView.page === pages - 1 ? ' disabled' : ''}>다음</button></div>` : '';
  setView(`<h1 id="runs-page">작업 기록</h1><p class="sub">GUI 에서 실행한 작업입니다. GUI 를 다시 띄워도 남고, 최근 200건까지 보관합니다.</p>
    <div class="panel">${filter}${roots.length ? `<table class="list runs-table"><thead><tr><th>시각</th><th>종류</th><th>내용</th>${noted ? '<th>비고</th>' : ''}<th>상태</th></tr></thead><tbody>${pageRows.map(([r, i]) => {
      const last = chainOf(r)[0];
      const kind = esc(KIND_LABEL[r.kind] || r.kind) + (r.kind === 'publish' && last.phase === 'confirm' ? '' : PHASE_LABEL[r.phase] || '');
      const state = last.phase === 'prepare' && last.status === 'done'
        ? unpublishedChip()
        : esc(statusText(last.status)) + (last.pending_approvals ? waitingChip() : '') + (last.pending_questions ? askingChip() : '');
      return `<tr><td class="nowrap">${when(r.created)}</td><td class="nowrap">${kind}${sourceChip(r)}</td><td class="msg" title="${esc(r.title)}"><a href="#/run/${r.id}">${esc(r.title)}</a></td>${noted ? `<td>${notes[i] || '<span class="hint">-</span>'}</td>` : ''}<td class="nowrap">${state}</td></tr>`;
    }).join('')}</tbody></table>${pager}` : '<p class="empty">아직 실행한 작업이 없습니다.</p>'}</div>`);
  document.querySelectorAll('input[name=runs-kind]').forEach(r => r.addEventListener('change', () => { runsView.kind = r.value; runsView.page = 0; pageRuns(); }));
  document.querySelectorAll('.pager [data-page]').forEach(b => b.addEventListener('click', () => { runsView.page = Number(b.dataset.page); pageRuns(); window.scrollTo(0, 0); }));
  onRuns(document.getElementById('runs-page'), list => { if (runsSignature(list) !== seen) pageRuns(); });
}

// Keeps the window at the bottom of `el` while it grows (answer text, a new turn, an approval card, the confirmation
// step), like a terminal: opening the page lands on the newest part, and scrolling up to read stops following until
// the reader comes back to the bottom. The returned function jumps to the bottom and follows again, for a new entry
// the reader just added.
function followBottom(el) {
  const doc = document.scrollingElement;
  let follow = true;
  const stop = () => { observer.disconnect(); window.removeEventListener('scroll', onScroll); };
  const onScroll = () => { if (!el.isConnected) return stop(); follow = doc.scrollHeight - doc.scrollTop - doc.clientHeight < 80; };
  const observer = new ResizeObserver(() => { if (!el.isConnected) return stop(); if (follow) doc.scrollTop = doc.scrollHeight; });
  observer.observe(el);
  window.addEventListener('scroll', onScroll, { passive: true });
  return () => { follow = true; doc.scrollTop = doc.scrollHeight; };
}

// A run started on a page (connect, fetch, publish, cleanup) is followed like the run page: the window jumps to the
// bottom and keeps up while the run grows, until the reader scrolls up. One follower per output box.
function followRun(out) {
  if (!out.toBottom) out.toBottom = followBottom(out);
  out.toBottom();
}

async function pageRun(id) {
  setView('<p class="sub"><a href="#/runs">← 작업 기록</a></p><div id="out"></div>');
  followBottom(document.getElementById('out'));
  let root = id;
  try { root = rootOf(await api(`/api/runs/${id}`)); } catch (_) { /* rendered as not found */ }
  renderChain(document.getElementById('out'), root);
}

// ---- sidebar footer: approvals, accounts, plugin, environment -------------
let awsExpiryTimer = null;
// What the one-line summary shows; filled by whoami(), the expiry timer and the plugin check.
const foot = { gh: null, aws: null, awsLeft: null, slack: null, update: null, plugin: true, claude: true, gui: null, open: false };
const CHEVRON = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M5 6l3-3 3 3M5 10l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// The Claude CLI's Slack connector: monitoring and the bot's Slack thread reads go through it. The CLI does not say
// which Slack account it signed in with, so the row shows the connection state.
const SLACK_STATE = { ok: ['ok', '연결됨'], not_logged_in: ['warn', '로그인 필요'], missing: ['warn', '연결 안 됨'] };
function summaryRows(ghSw, placeholder = '') {
  return ['GitHub', 'AWS', 'Slack', 'Dougle', 'Claude'].map(k => `<div class="srow" data-k="${k}"><i class="dot"></i><span class="k">${k}</span><span class="v">${placeholder}</span>${k === 'GitHub' ? ghSw : ''}</div>`).join('');
}
// Collapsed rows: who or which version when fine, otherwise what needs attention.
function drawSummary() {
  const rows = document.getElementById('status-items');
  if (!rows) return;
  const left = foot.awsLeft;
  const aws = !foot.aws ? ['warn', '로그인 안 됨']
    : left !== null && left <= 0 ? ['bad', '세션 만료됨']
    : left !== null && left <= 30 ? ['warn', `${left}분 남음`] : ['ok', foot.awsLabel];
  const list = [
    ['GitHub', ...(foot.gh ? ['ok', foot.gh] : ['bad', '로그인 필요'])],
    ['AWS', ...aws],
    ['Slack', ...(SLACK_STATE[foot.slack] || ['', ''])],
    ['Dougle', ...(foot.plugin && !foot.version ? ['checking', ''] : !foot.plugin ? ['bad', '설치 안 됨'] : foot.update ? ['warn', `v${foot.update} 업데이트 있음`]
      : foot.restart ? ['warn', 'GUI 재시작 필요'] : ['ok', `v${foot.version}`])],
    ['Claude', ...(foot.claude ? ['ok', foot.claude] : ['bad', '찾지 못함'])],
  ];
  list.forEach(([k, c, v]) => {
    const row = rows.querySelector(`.srow[data-k="${k}"]`);
    if (!row) return;
    row.hidden = !c;
    row.className = `srow ${c}`;
    row.querySelector('.dot').className = `dot ${c}`;
    const value = row.querySelector('.v');
    // The hourglass is drawn once while the version is read, so polling does not restart its turn.
    if (c === 'checking') { if (!value.querySelector('.spin')) value.innerHTML = checkingText(); }
    else value.textContent = v || '';
  });
}
function bindStatusPanel() {
  const button = document.getElementById('status-summary');
  const panel = document.getElementById('status-panel');
  const set = open => {
    foot.open = open;
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    document.removeEventListener('click', outside);
    document.removeEventListener('keydown', onKey);
    if (open) { document.addEventListener('click', outside); document.addEventListener('keydown', onKey); }
  };
  const outside = ev => { if (ev.target.isConnected && !panel.contains(ev.target) && !button.contains(ev.target)) set(false); };
  // While the account menu inside the panel is open, Escape closes only that menu.
  const onKey = ev => {
    if (ev.key !== 'Escape' || document.querySelector('#whoami .switch-menu:not([hidden])')) return;
    set(false);
    button.focus();
  };
  button.addEventListener('click', ev => { if (!ev.target.closest('.switcher, .switch-menu')) set(!foot.open); });
  button.addEventListener('keydown', ev => {
    if (ev.target === button && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); set(!foot.open); }
  });
  set(foot.open);
}
function showAwsExpiry() {
  clearInterval(awsExpiryTimer);
  const el = document.getElementById('aws-expiry');
  if (!el) return;
  const end = new Date(el.dataset.expires);
  if (isNaN(end)) { el.textContent = ''; return; }
  const draw = () => {
    const left = Math.floor((end - Date.now()) / 60000);
    const at = end.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
    const dot = document.getElementById('aws-dot');
    if (dot) dot.className = `dot ${left <= 0 ? 'bad' : left <= 30 ? 'warn' : 'ok'}`;
    foot.awsLeft = left;
    drawSummary();
    el.classList.toggle('bad', left <= 30);
    el.textContent = left <= 0 ? '세션 만료됨'
      : `${at} 만료(${left >= 60 ? `${Math.floor(left / 60)}시간 ` : ''}${left % 60}분 남음)`;
  };
  draw();
  awsExpiryTimer = setInterval(draw, 60000);
}

// The status card shows right away with "확인 중…" rows and fills in when the server answers. It is checked again
// when the window comes back (a login done in a terminal shows up), at most every 15 seconds, and every minute.
let whoamiBusy = false;
let whoamiAt = 0;
let awsPolling = false;
async function whoami() {
  const el = document.getElementById('whoami');
  if (!el.innerHTML.trim()) {
    el.innerHTML = `<div class="status-wrap"><div class="status-summary"><div class="status-items" id="status-items">${summaryRows('', checkingText())}</div></div></div>`;
  }
  if (whoamiBusy) return;
  whoamiBusy = true;
  whoamiAt = Date.now();
  let who, cfg;
  try { [who, cfg] = await Promise.all([api('/api/whoami'), api('/api/config')]); }
  catch (_) { if (!document.getElementById('status-panel')) el.textContent = ''; return; }
  finally { whoamiBusy = false; }
  const aws = who.aws;
  const awsLabel = aws ? esc(aws.role ? `${aws.account} · ${aws.role}` : aws.account) : '로그인 안 됨';
  const accounts = who.gh_accounts || [];
  const ghSw = accounts.length > 1 ? `<button type="button" class="switcher" data-gh-switch aria-haspopup="menu" aria-expanded="false" title="GitHub 계정 전환">
          ${CHEVRON}</button>
        <div class="switch-menu" data-gh-menu role="menu" hidden><div class="menu-head">계정 전환</div>${accounts.map(a => `<button type="button" role="menuitem" data-login="${esc(a)}"${a === who.gh ? ' class="on" aria-current="true"' : ''}><span class="check">${a === who.gh ? '✓' : ''}</span>${esc(a)}</button>`).join('')}</div>` : '';
  el.innerHTML = `${cfg.approvals ? `<div class="foot-card">
      <label class="switch-row" title="켜져 있으면 스킬이 실행하는 명령(DB·인프라 조회, 공유하기의 GitHub 게시 등)을 확인 카드 없이 바로 실행합니다. 켤 때 이미 떠 있는 카드도 허용합니다. GUI 를 다시 띄우면 켜진 상태로 돌아갑니다.">
        <input type="checkbox" class="switch" id="auto-approve" ${cfg.auto_approve ? 'checked' : ''}>
        <span><b>승인 없이 실행</b><small id="auto-hint"></small></span>
      </label>
    </div>` : ''}
    <div class="status-wrap"><div class="status-panel" id="status-panel" hidden>
    <div class="foot-card">
      <div class="kv gh-row"><span class="k">GitHub</span><span class="v" title="GitHub CLI(gh) 로그인 계정. 가져오기·공유하기가 이 계정으로 저장소를 읽고 씁니다."><i class="dot ${who.gh ? 'ok' : 'bad'}"></i>${who.gh ? esc(who.gh) : '로그인 필요'}</span>
        ${ghSw}
      </div>
    </div>
    <div class="foot-card">
      <div class="kv" title="DB 조회·인프라 확인은 현재 AWS 자격증명으로 실행됩니다. 프로필: ${esc(aws ? aws.profile : '')}"><span class="k">AWS</span><span class="v"><i class="dot ${aws ? 'ok' : 'warn'}" id="aws-dot"></i>${awsLabel}</span></div>
      ${aws && aws.expires ? `<div class="kv-sub" id="aws-expiry" data-expires="${esc(aws.expires)}"></div>` : ''}
      ${who.aws_login ? `<button class="mini end" id="aws-login" title="터미널 창에서 ${esc(who.aws_login)} 를 엽니다. 비밀번호·MFA·역할 선택은 그 창에서 직접 하고, 성공하면 창이 닫히고 이 화면으로 돌아옵니다.">${aws ? '재로그인' : '로그인'}</button>` : ''}
    </div>
    ${who.slack && who.slack !== 'unknown' ? `<div class="foot-card">
      <div class="kv" title="Claude CLI 의 Slack 연결(claude.ai Slack 커넥터). 문의 채널 모니터링과 봇이 답변할 때 Slack 스레드를 읽는 데 씁니다. 어느 Slack 계정인지는 CLI 가 알려 주지 않습니다."><span class="k">Slack</span><span class="v"><i class="dot ${SLACK_STATE[who.slack][0]}"></i>${SLACK_STATE[who.slack][1]}</span></div>
      <button class="mini end" id="slack-connect" title="터미널 창에서 claude 를 엽니다. 그 창에서 /mcp → Slack 을 골라 연결하거나, 다시 인증해 다른 계정으로 바꿉니다(브라우저 로그인). 계정을 바꿀 때도 재연결을 누릅니다.">${who.slack === 'ok' ? '재연결' : '연결'}</button>
    </div>` : ''}
    <div class="foot-card" id="plugin"><div class="kv" title="Dougle 버전 (스킬과 GUI)"><span class="k">Dougle</span><span class="v">${checkingText()}</span></div></div>
    <div class="foot-card" id="env">
      <div class="kv" title="${esc(who.claude.path || 'Claude CLI 를 찾지 못했습니다. --claude-bin 으로 경로를 지정해 주세요.')}"><span class="k">Claude</span><span class="v"><i class="dot ${who.claude.path ? 'ok' : 'bad'}"></i>${who.claude.path ? esc(who.claude.version ? `v${who.claude.version}` : '연결됨') : '찾지 못함'}</span></div>
      <div class="kv"><span class="k">Slack 봇</span><span class="v" id="env-bot">${checkingText()}</span></div>
      <div class="kv" title="${esc(cfg.store)}"><span class="k">저장소</span><span class="v" id="env-store">${esc(cfg.store.replace(/^\/(Users|home)\/[^/]+/, '~'))}</span></div>
    </div>
    </div>
    <div class="status-summary" id="status-summary" role="button" tabindex="0" aria-controls="status-panel" aria-expanded="false" title="계정·스킬·환경 상태. 누르면 자세히 보고 로그인·전환·업데이트할 수 있습니다."><div class="status-items" id="status-items">${summaryRows(ghSw)}</div></div></div>`;
  Object.assign(foot, { gh: who.gh, aws, slack: who.slack, awsLeft: null, awsLabel: aws ? aws.role || aws.account : '',
    claude: who.claude.path ? (who.claude.version ? `v${who.claude.version}` : '연결됨') : null });
  bindStatusPanel();
  drawSummary();
  pluginSeen = '';
  pluginBadge();
  envStatus();
  const auto = document.getElementById('auto-approve');
  if (auto) {
    const hint = () => {
      document.getElementById('auto-hint').textContent = auto.checked ? '명령을 확인 없이 실행' : '명령마다 승인 카드 표시';
    };
    hint();
    auto.addEventListener('change', async () => {
      try { auto.checked = (await api('/api/approvals/auto', { body: { on: auto.checked } })).auto_approve; }
      catch (_) { auto.checked = !auto.checked; }
      hint();
    });
  }
  const login = document.getElementById('aws-login');
  if (login) login.addEventListener('click', () => awsLogin(aws));
  const slackButton = document.getElementById('slack-connect');
  if (slackButton) slackButton.addEventListener('click', () => slackConnect(who.slack));
  document.querySelectorAll('#whoami [data-gh-switch]').forEach(ghSwitch => {
    const menu = ghSwitch.nextElementSibling;
    const close = () => { menu.hidden = true; ghSwitch.setAttribute('aria-expanded', 'false'); document.removeEventListener('click', outside); document.removeEventListener('keydown', onKey); };
    const outside = ev => { if (!menu.contains(ev.target) && !ghSwitch.contains(ev.target)) close(); };
    const onKey = ev => { if (ev.key === 'Escape') { close(); ghSwitch.focus(); } };
    ghSwitch.addEventListener('click', () => {
      if (!menu.hidden) return close();
      menu.hidden = false;
      ghSwitch.setAttribute('aria-expanded', 'true');
      document.addEventListener('click', outside);
      document.addEventListener('keydown', onKey);
      (menu.querySelector('button:not(.on)') || menu.querySelector('button')).focus();
    });
    menu.querySelectorAll('[data-login]').forEach(item => item.addEventListener('click', async () => {
      const to = item.dataset.login;
      close();
      if (to === who.gh) return;
      if (!confirm(`GitHub 계정을 ${who.gh || '(없음)'} → ${to} 로 바꿀까요? 이후 가져오기·공유하기가 ${to} 계정으로 실행됩니다.`)) return;
      ghSwitch.disabled = true;
      try { await api('/api/gh/switch', { body: { login: to } }); } catch (e) { alert(message(e.message || e)); }
      whoami();
    }));
  });
  showAwsExpiry();
}

// Plugin version with an always-present button: a click checks the marketplace again and updates when newer.
// The badge checks again every minute, so a released version shows up without a reload. The GUI runs from the
// plugin's install folder, so an update restarts it there; the page waits for the new server and reloads itself.
let pluginSeen = '';
let pluginBusy = false;
async function pluginBadge() {
  const el = document.getElementById('plugin');
  if (!el || pluginBusy) return;
  let st;
  try { st = await api('/api/plugin'); } catch (_) { return; }
  Object.assign(foot, { plugin: !!st.installed, version: st.installed, update: st.update_available ? st.latest : null,
    restart: st.restart_needed });
  drawSummary();
  const seen = JSON.stringify([st.installed, st.latest, st.update_available, st.restart_needed]);
  if (seen === pluginSeen || pluginBusy) return;
  pluginSeen = seen;
  const label = st.update_available ? `v${esc(st.latest)} 업데이트` : st.restart_needed ? 'GUI 재시작' : '업데이트';
  const tip = st.restart_needed && !st.update_available
    ? `새 버전 ${st.installed} 이 설치돼 있습니다. GUI 를 다시 시작하면 화면에도 적용됩니다.`
    : '마켓플레이스의 최신 버전을 확인해 새 버전이 있으면 업데이트합니다.';
  el.innerHTML = `<div class="kv" title="Dougle 버전 (스킬과 GUI). 스킬은 다음 작업부터, GUI 는 다시 시작하면 새 버전이 적용됩니다. 새 버전은 1분마다 확인합니다."><span class="k">Dougle</span><span class="v">${st.installed ? `v${esc(st.installed)}` : '설치 안 됨'}</span><button class="mini${st.update_available || st.restart_needed ? ' primary' : ''}" id="plugin-action" title="${esc(tip)}">${label}</button></div>`;
  document.getElementById('plugin-action').addEventListener('click', async ev => {
    const button = ev.target;
    pluginBusy = true;
    button.disabled = true;
    try {
      if (st.restart_needed && !st.update_available) {
        if (!confirm('GUI 를 새 버전으로 재시작할까요? 실행 중인 작업이 없을 때만 진행합니다.')) return;
        await api('/api/gui/restart', { body: {} });
        return awaitRestart(button, st.installed);
      }
      button.innerHTML = checkingText();
      const now = await api('/api/plugin?fresh=1');
      if (!now.update_available) {
        alert(now.latest ? `최신 버전(${now.installed})입니다.` : '최신 버전을 확인하지 못했습니다. gh 로그인과 네트워크를 확인해 주세요.');
        return;
      }
      if (!confirm(`dougle ${now.installed} → ${now.latest} 로 업데이트할까요? 스킬은 다음 작업부터 새 버전을 쓰고, GUI 는 바로 다시 시작합니다.`)) return;
      button.innerHTML = `${runningIcon()} 업데이트 중…`;
      const after = await api('/api/plugin/update', { body: {} });
      if (after.restarting) return awaitRestart(button, after.installed);
      alert(`dougle ${after.installed} 로 업데이트했습니다.`);
    } catch (e) { alert(message(e.message || e)); }
    finally { if (!button.dataset.restarting) { pluginBusy = false; pluginSeen = ''; pluginBadge(); } }
  });
}
// The old server answers until it execs; the new one no longer reports a restart as needed.
function awaitRestart(button, version) {
  button.dataset.restarting = '1';
  button.innerHTML = `${runningIcon()} 재시작 중…`;
  const started = Date.now();
  const poll = setInterval(async () => {
    let after;
    try { after = await api('/api/plugin'); } catch (_) { return; }
    if ((!after.restart_needed && after.installed === version) || Date.now() - started > 60000) { clearInterval(poll); location.reload(); }
  }, 1500);
}
setInterval(pluginBadge, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) pluginBadge(); });

async function envStatus() {
  const bot = document.getElementById('env-bot');
  const store = document.getElementById('env-store');
  api('/api/bot').then(({ bot: b }) => {
    const state = !b.installed || (b.status && b.status.runtime_installed === false) ? ['', '설치 안 됨'] : b.error ? ['bad', '상태 확인 실패']
      : b.status ? (b.status.running ? ['ok', '실행 중'] : ['warn', '중지됨']) : ['', '알 수 없음'];
    bot.innerHTML = `<a href="#/bot"><i class="dot ${state[0]}"></i>${state[1]}</a>`;
  }).catch(() => { bot.textContent = '확인 실패'; });
  api('/api/overview').then(o => {
    store.parentElement.insertAdjacentHTML('afterend', `<div class="kv-sub">${o.exists ? `주제 ${o.topics}개 · 소스 ${o.sources}개` : '아직 없음'}</div>`);
  }).catch(() => {});
}

// The Slack connector signs in through the Claude CLI's own /mcp flow in a terminal window, which closes by itself
// once it is connected (or when claude is quit, for a re-authentication); the row updates when the window is done.
let slackPoll = null;
async function slackConnect(before) {
  const button = document.getElementById('slack-connect');
  try { await api('/api/slack/connect', { body: { connected: before === 'ok' } }); } catch (e) { return alert(message(e.message || e)); }
  button.disabled = true;
  button.textContent = '터미널에서 연결 중…';
  const started = Date.now();
  clearInterval(slackPoll);
  slackPoll = setInterval(async () => {
    let state;
    try { state = await api('/api/slack/connect'); } catch (_) { return; }
    if (state.connect !== 'running' || Date.now() - started > 11 * 60 * 1000) {
      if (state.connect === 'error') alert('Slack 연결 창을 열거나 확인하지 못했습니다. 터미널에서 claude 를 실행한 뒤 /mcp 로 Slack 을 연결해 주세요.');
      clearInterval(slackPoll);
      whoami();
    }
  }, 3000);
}

// The login runs in a terminal (password, MFA, role); watch the caller identity until it changes.
let awsPoll = null;
async function awsLogin(before) {
  const button = document.getElementById('aws-login');
  try { await api('/api/aws/login', { body: {} }); } catch (e) { return alert(message(e.message || e)); }
  button.disabled = true;
  button.textContent = '터미널에서 로그인 중…';
  const was = before ? before.account : '';
  const wasExpires = before ? before.expires || '' : '';
  const started = Date.now();
  clearInterval(awsPoll);
  awsPolling = true;
  awsPoll = setInterval(async () => {
    let who, login;
    try { [who, login] = await Promise.all([api('/api/whoami'), api('/api/aws/login')]); } catch (_) { return; }
    const now = who.aws ? who.aws.account : '';
    // A re-login to the same account only moves the session's expiry, which counts as done too.
    const renewed = who.aws && who.aws.expires && who.aws.expires !== wasExpires;
    if (login.login !== 'running' || (now && now !== was) || renewed || Date.now() - started > 11 * 60 * 1000) {
      if (login.login === 'kept') alert('AWS 로그인이 실패해 터미널 창을 열어 두었습니다. 창의 오류를 확인해 주세요.');
      clearInterval(awsPoll);
      awsPolling = false;
      whoami();
    }
  }, 4000);
}

// ---- theme and narrow-screen menu ------------------------------------------
// The theme buttons switch between light and dark; theme.js applied the saved one (or the system's) before paint.
const THEME_ICON = {
  light: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  dark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
};
const THEME_LABEL = { light: '라이트', dark: '다크' };
const otherTheme = theme => (theme === 'dark' ? 'light' : 'dark');
function drawThemeButtons() {
  const theme = window.dougleTheme ? window.dougleTheme.get() : 'light';
  document.querySelectorAll('[data-theme-toggle]').forEach(button => {
    button.innerHTML = THEME_ICON[theme];
    button.title = `화면 테마: ${THEME_LABEL[theme]} (누르면 ${THEME_LABEL[otherTheme(theme)]})`;
    button.setAttribute('aria-label', button.title);
  });
}
document.querySelectorAll('[data-theme-toggle]').forEach(button => button.addEventListener('click', () => {
  if (!window.dougleTheme) return;
  window.dougleTheme.set(otherTheme(window.dougleTheme.get()));
  drawThemeButtons();
}));
if (window.dougleTheme) window.dougleTheme.onSystemChange(drawThemeButtons);
drawThemeButtons();

// On a narrow screen the side menu is a drawer: it opens from the top bar and closes on a pick, the scrim or Escape.
function setMenu(open) {
  document.body.classList.toggle('menu-open', open);
  document.getElementById('scrim').hidden = !open;
  document.getElementById('menu-open').setAttribute('aria-expanded', String(open));
  if (open) document.querySelector('.side a.on, .side a[data-nav]').focus({ preventScroll: true });
}
document.getElementById('menu-open').addEventListener('click', () => setMenu(true));
document.getElementById('menu-close').addEventListener('click', () => setMenu(false));
document.getElementById('scrim').addEventListener('click', () => setMenu(false));
document.querySelectorAll('.side a[data-nav], .side .brand').forEach(a => a.addEventListener('click', () => setMenu(false)));
document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && document.body.classList.contains('menu-open')) setMenu(false); });

// A menu with sub-items folds and unfolds with its toggle; the choice is remembered per browser.
const NAV_FOLD_KEY = 'dougle-nav-folded';
const foldedGroups = () => { try { return JSON.parse(localStorage.getItem(NAV_FOLD_KEY)) || []; } catch (_) { return []; } };
function setNavGroup(id, open, remember) {
  const group = document.getElementById(id);
  const toggle = document.querySelector(`[data-nav-toggle="${id}"]`);
  if (!group || !toggle) return;
  group.hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
  const name = toggle.previousElementSibling ? toggle.previousElementSibling.textContent.trim() : '';
  toggle.setAttribute('aria-label', `${name} 하위 메뉴 ${open ? '접기' : '펼치기'}`);
  if (!remember) return;
  const folded = foldedGroups().filter(g => g !== id);
  if (!open) folded.push(id);
  try { localStorage.setItem(NAV_FOLD_KEY, JSON.stringify(folded)); } catch (_) { /* private mode: lasts until reload */ }
}
document.querySelectorAll('[data-nav-toggle]').forEach(toggle => {
  const id = toggle.dataset.navToggle;
  setNavGroup(id, !foldedGroups().includes(id), false);
  toggle.addEventListener('click', () => setNavGroup(id, toggle.getAttribute('aria-expanded') !== 'true', true));
});

// ---- router --------------------------------------------------------------
function route() {
  closeStreams();
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query] = raw.split('?');
  const params = new URLSearchParams(query || '');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const section = { topic: 'knowledge', source: 'sources', run: 'runs' }[parts[0]] || parts[0] || 'knowledge';
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === section));
  // Opening a sub-item (from a link or the address bar) unfolds its group for this visit without changing the choice.
  const active = document.querySelector('.nav-group a.on');
  if (active && active.closest('.nav-group').hidden) setNavGroup(active.closest('.nav-group').id, true, false);
  switch (parts[0]) {
    case undefined: return pageKnowledge();
    case 'topic': return pageTopic(parts[1], parts[2]);
    case 'sources': return pageSources();
    case 'source': return pageSource(parts[1]);
    case 'ask': return pageAsk(params);
    case 'connect': return pageConnect();
    case 'fetch': return pageFetch();
    case 'publish': return pagePublish();
    case 'remove': return pageRemove();
    case 'bot': return pageBot();
    case 'runs': return pageRuns();
    case 'run': return pageRun(parts[1]);
    default: return setView('<p class="empty">페이지를 찾을 수 없습니다.</p>');
  }
}
// Refresh the account status on return to the window and every minute while visible, unless a menu inside it is open
// (the redraw would close it) or an AWS login is being watched.
function refreshWhoami(force) {
  if (document.hidden || awsPolling || whoamiBusy) return;
  if (document.querySelector('#whoami .switch-menu:not([hidden])')) return;
  if (!force && Date.now() - whoamiAt < 15000) return;
  whoami();
}
document.addEventListener('visibilitychange', () => refreshWhoami(false));
window.addEventListener('focus', () => refreshWhoami(false));
setInterval(() => refreshWhoami(true), 60000);
window.addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshActive(); });
route();
refreshActive();
whoami();
setInterval(refreshActive, 4000);
