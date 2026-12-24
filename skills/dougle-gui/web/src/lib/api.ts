// ---- token & api ---------------------------------------------------------
const TOKEN_KEY = 'dougle-gui-token';
let captured = '';

// The address printed in the terminal carries the token in the hash; it is kept for the tab and taken out of the
// address bar before anything else reads the hash.
export function captureToken() {
  const match = location.hash.match(/token=([A-Za-z0-9_-]+)/);
  if (match) {
    try { sessionStorage.setItem(TOKEN_KEY, match[1]); } catch (_) { /* private mode */ }
    captured = match[1];
    history.replaceState(null, '', location.pathname + '#/');
  }
}
export function token(): string {
  if (captured) return captured;
  try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch (_) { return ''; }
}

export const ERRORS: Record<string, string> = {
  invalid_token: '이 GUI 는 접속 토큰을 요구합니다. 터미널에 출력된 주소(#token=…)로 다시 열어 주세요.',
  json_required: '요청 형식이 올바르지 않습니다.',
  another_run_active: '다른 작업이 실행 중입니다. 끝난 뒤 재시도해 주세요.',
  invalid_agent: '지원하는 에이전트를 선택해 주세요.',
  invalid_model: '선택한 모델을 사용할 수 없습니다. 다른 모델을 선택해 주세요.',
  agent_locked: '이 GUI의 에이전트는 실행 옵션으로 지정됐습니다.',
  agent_settings_write_failed: '에이전트 설정을 저장하지 못했습니다. GUI 설정 폴더의 권한을 확인해 주세요.',
  claude_not_found: 'Claude CLI 를 찾지 못했습니다. dougle-gui 를 --claude-bin 옵션과 함께 실행해 주세요.',
  codex_not_found: 'Codex CLI를 찾지 못했습니다. dougle-gui를 --codex-bin 옵션과 함께 실행해 주세요.',
  codex_start_failed: 'Codex 작업을 시작하지 못했습니다. 실행 파일 경로와 작업 폴더를 확인해 주세요.',
  claude_start_failed: 'Claude CLI 를 시작하지 못했습니다.',
  empty_input: '내용을 입력해 주세요.',
  empty_repo: '저장소 주소를 입력해 주세요.',
  empty_scope: '공유할 지식 패키지를 입력해 주세요.',
  unsupported_repository: 'GitHub 저장소 주소(https://github.com/조직/저장소)를 입력해 주세요.',
  unsafe_manifest: '팀 자료 목록에서 민감정보가 의심되거나 검사를 마치지 못했습니다. 내용을 확인한 뒤 다시 시도해 주세요.',
  repository_not_accessible: '저장소를 찾을 수 없거나 접근 권한이 없습니다. 주소와 gh 로그인 계정(gh auth status)을 확인해 주세요.',
  gh_not_found: 'GitHub CLI(gh)를 찾지 못했습니다. gh 를 설치하고 로그인해 주세요.',
  gh_not_logged_in: 'gh 로그인이 필요합니다. 터미널에서 gh auth login 을 실행해 주세요.',
  recovery_stale: '백업이 바뀌었거나 확인할 수 없습니다. 목록을 새로고침해 주세요.',
  recovery_unavailable: '삭제한 자료 목록을 불러올 수 없습니다.',
  team_counts_unavailable: '변경 건수를 확인할 수 없습니다. 가져오기에서 최신 패키지를 확인해 주세요.',
  gh_timeout: 'GitHub 응답이 늦어 확인하지 못했습니다. 잠시 후 재시도해 주세요.',
  gh_failed: 'GitHub 저장소를 읽지 못했습니다.',
  input_too_long: '입력이 너무 깁니다.',
  invalid_source: '실행 출처(source)는 60자 이하의 한 줄 문자열이어야 합니다.',
  preparation_not_finished: '게시 준비가 아직 끝나지 않았습니다.',
  already_confirmed: '이미 게시를 진행했거나 다시 준비한 비교 결과입니다. 가장 최근 비교 결과에서 진행해 주세요.',
  fix_empty: '변경이 필요한 항목을 하나 이상 골라 주세요.',
  fix_selection_invalid: '이 비교 결과에서 변경이 필요한 항목이나 그 변경안이 아닙니다. 화면을 새로고침해 주세요.',
  fix_not_found: '변경안을 찾지 못했습니다. 실행 기록을 확인하고 "다시 제안"을 눌러 주세요.',
  fix_invalid: '변경안을 읽을 수 없어 보여 드리지 못했습니다. "다시 제안"을 눌러 주세요.',
  not_found: '찾을 수 없습니다.',
  gh_account_unknown: 'gh 에 로그인돼 있지 않은 계정입니다. 터미널에서 gh auth login 으로 먼저 추가해 주세요.',
  gh_switch_failed: 'GitHub 계정을 바꾸지 못했습니다.',
  gh_switch_runs_active: '실행 중인 작업이 끝난 뒤 계정을 바꿔 주세요. 작업 도중에 바꾸면 한 작업에 두 계정이 함께 쓰입니다.',
  aws_cli_not_found: 'aws CLI 를 찾지 못했습니다. AWS CLI(또는 saml2aws)를 설치해 주세요.',
  slack_connect_unsupported_os: '터미널 창 자동 열기는 macOS 에서만 지원합니다. 터미널에서 claude 를 실행한 뒤 /mcp 로 Slack 을 연결해 주세요.',
  slack_connect_terminal_failed: '터미널을 열지 못했습니다. 처음 실행할 때는 macOS 가 터미널 제어 권한을 묻습니다. 권한을 허용한 뒤 다시 누르거나, 터미널에서 claude 를 실행한 뒤 /mcp 로 Slack 을 연결해 주세요.',
  aws_login_unsupported_os: '터미널 창 자동 열기는 macOS 에서만 지원합니다. 터미널에서 직접 로그인해 주세요.',
  plugin_update_runs_active: '실행 중인 작업이 끝난 뒤 업데이트해 주세요.',
  plugin_update_failed: '공식 배포본을 준비하지 못했습니다. Git과 gh 로그인, 네트워크, 폴더 권한을 확인해 주세요.',
  gui_restart_unavailable: '플러그인 설치 폴더에서 실행한 GUI 가 아니라서 재시작하지 않았습니다. 터미널에서 GUI 를 다시 실행해 주세요.',
  gui_update_runs_active: '실행 중인 작업이 있어 GUI 를 재시작하지 않았습니다. 작업이 끝난 뒤 다시 눌러 주세요.',
  resume_not_allowed: '이어서 지시할 수 있는 작업이 아닙니다. 새로 실행해 주세요.',
  question_not_found: '이미 끝난 질문입니다.',
  question_already_answered: '이미 답한 질문입니다.',
  empty_selection: '정리할 소스나 지식 패키지를 하나 이상 골라 주세요.',
  invalid_selection: '고른 대상의 형식이 올바르지 않습니다. 화면을 새로고침해 주세요.',
  invalid_action: '정리 방식이 올바르지 않습니다.',
  too_many_targets: '한 번에 100개까지 정리할 수 있습니다. 나눠서 실행해 주세요.',
  unknown_source: '고른 소스를 찾지 못했습니다. 이미 삭제됐을 수 있으니 화면을 새로고침해 주세요.',
  unknown_package: '고른 지식 패키지를 찾지 못했습니다. 이미 정리됐을 수 있으니 화면을 새로고침해 주세요.',
  compose_failed: 'Slack 답변 정리에 실패했습니다. 작업 기록에서 원인을 볼 수 있습니다.',
  invalid_thread_link: 'Slack 메시지 링크가 아닙니다. 스레드의 메시지에서 "링크 복사"로 얻은 주소를 넣어 주세요.',
  send_failed: '보내지 못했습니다. 작업 기록에서 원인을 볼 수 있습니다. Slack 연결이 해제됐다면 선택한 에이전트에서 Slack MCP를 다시 연결해 주세요.',
  send_target_required: '보낼 곳을 고르거나 스레드 링크를 넣어 주세요.',
  compose_not_available: '끝난 질문하기 답변만 Slack 답변으로 정리할 수 있습니다.',
  package_already_removed: '이미 정리한 지식 패키지입니다. 화면을 새로고침해 주세요.',
  preparation_stale: '게시 준비 뒤에 연결하기·가져오기·정리하기가 끝나 비교 결과가 달라졌을 수 있습니다. "다시 준비"로 새로 비교해 주세요.',
  body_too_large: '보낼 내용이 너무 깁니다. 줄여서 재시도해 주세요.',
  // Magazine
  magazine_not_found: '이 매거진을 Confluence 목록에서 찾지 못했습니다. 목록에서 다시 골라 주세요.',
  magazine_not_configured: '매거진 Confluence 설정이 아직 없습니다. 매거진 메뉴의 안내대로 연결해 주세요.',
  magazine_config_invalid: '매거진 Confluence 설정 파일의 형식이 맞지 않습니다. 매거진 메뉴의 예와 같은지 확인해 주세요.',
  magazine_no_token: '키체인에 Confluence API 토큰이 없습니다. 매거진 메뉴의 안내대로 터미널에서 넣어 주세요.',
  magazine_html_missing: '이 매거진의 Confluence 페이지에 HTML 첨부가 없습니다.',
  magazine_figure_not_found: '이 그림을 매거진에서 찾지 못했습니다.',
  magazine_too_large: '매거진 파일이 너무 커서 열지 않았습니다.',
  confluence_auth_failed: 'Confluence 인증에 실패했습니다. 키체인의 API 토큰과 설정의 이메일을 확인해 주세요.',
  confluence_not_found: 'Confluence에서 매거진 페이지를 찾지 못했습니다. 설정의 부모 페이지 ID를 확인해 주세요.',
  confluence_unreachable: 'Confluence에 연결하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.',
  confluence_failed: 'Confluence 응답을 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.',
  slack_sender_setup: 'Codex에서 Slack 커넥터 또는 slack MCP를 연결하고 slack_send_message 권한을 확인해 주세요.',
  invalid_self_dm: '등록된 내 DM 한 곳만 선택해 주세요.',
  unique_self_dm_required: '내 DM을 한 곳만 등록해 주세요.',
  unsafe_self_dm_config: '내 DM 설정 파일의 소유자와 쓰기 권한을 확인해 주세요.',
  invalid_self_dm_command: '내 DM 전송 프로그램의 절대 경로와 실행 권한을 확인해 주세요.',
  unsafe_self_dm_command: '내 DM 전송 프로그램의 소유자와 쓰기 권한을 확인해 주세요.',
  plugin_update_changed: '설치 상태나 최신 버전이 바뀌었습니다. 다시 확인해 주세요.',
  invalid_channel: '채널은 C/G 로 시작하는 채널 ID 나 https://….slack.com/archives/… 채널 URL 이어야 합니다.',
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
  send_in_progress: '이 답변을 전송 중입니다. 끝날 때까지 기다려 주세요.',
  qna_pending_or_uncertain: '이 문의는 처리 중이거나 이전 전송 결과가 확인되지 않았습니다. 중복 전송을 막기 위해 중단했습니다. 내 DM을 확인해 주세요.',
  qna_request_conflict: '같은 원문에 다른 요청이 기록되어 있어 중단했습니다. 기존 실행 기록과 내 DM을 확인해 주세요.',
  qna_already_sent: '이 문의의 답변은 이미 내 DM으로 보냈습니다.',
  already_sent: '이미 이 대상에 보냈습니다. 재전송하려면 "그래도 재전송"을 선택해 주세요.',
  delivery_uncertain: 'Slack 에 게시됐는지 확인하지 못했습니다. 중복 게시를 막기 위해 자동으로 재전송하지 않습니다. Slack 에서 확인한 뒤 필요하면 "재전송"으로 보내 주세요.',
  delivery_record_unavailable: '중복 전송 방지 기록을 저장할 수 없어 Slack 전송을 시작하지 못했습니다.',
  reply_rules_unavailable: '답변 작성 규칙을 읽지 못했습니다. Dougle 스킬 파일을 확인해 주세요.',
  invalid_slack_reply: '존댓말과 서명을 확인하고 질문 링크, 출처, 내부 자료를 제외해 주세요.',
  slack_signature_required: '답변 마지막 줄에 ✦ dougle 서명이 한 번 있어야 전송할 수 있습니다.',
  empty_message: '보낼 내용이 비어 있습니다.',
  invalid_text: '보낼 내용에 쓸 수 없는 문자가 있습니다.',
};
export function message(code: string): string { return ERRORS[code] || `요청을 처리하지 못했습니다 (${code}).`; }

// An error from the server carries its error code as the message, and the missing Slack scope when there is one.
export class ApiError extends Error {
  needed?: string;
}
export type Err = { message?: string; needed?: string } | string;
export const errorCode = (err: Err): string => (typeof err === 'string' ? err : err.message || String(err));

// Paths are resolved against the page's <base>, so the GUI also works under a path such as /dougle/ when Tailscale
// Serve forwards the phone's address to it.
export const local = (path: string) => `.${path}`;

// `signal` cancels a request nobody waits for any more (a search replaced by newer words).
export async function api<T = any>(path: string, options: { body?: unknown; method?: string; signal?: AbortSignal } = {}): Promise<T> {
  const init: RequestInit & { headers: Record<string, string> } = { headers: {} };
  if (options.signal) init.signal = options.signal;
  if (token()) init.headers['X-Dougle-Token'] = token();
  if (options.body !== undefined) {
    init.method = 'POST';
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  } else if (options.method) {
    init.method = options.method;
  }
  const response = await fetch(local(path), init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new ApiError(data.error || String(response.status));
    if (typeof data.needed === 'string') err.needed = data.needed;
    throw err;
  }
  return data;
}

export const sleep = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
