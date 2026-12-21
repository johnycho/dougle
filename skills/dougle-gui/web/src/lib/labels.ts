export type Label = [string, string, string];

// Labels and plain-language meanings shared by chips (tooltips) and the legend.
export const FRESH: Record<string, Label> = {
  current_at_observation: ['확인됨', 'ok', '원본을 읽고 정리한 시점에 맞았던 내용입니다. 그 뒤 원본이 바뀌었을 수 있어 실시간 정답을 보장하지는 않습니다.'],
  needs_recheck: ['재확인 필요', 'warn', '팀 지식에서 가져왔거나 원본이 바뀐 것으로 보여, 이 PC에서 원본을 재확인해야 하는 내용입니다. 관련 질문을 하면 그때 확인합니다.'],
  unavailable: ['원본 접근 불가', 'bad', '원본을 읽을 수 없어 현재 근거로 쓰지 않는 내용입니다. 기록은 남겨 둡니다.'],
  superseded: ['대체됨', '', '정정이나 새로 확인한 내용으로 대체된 이전 내용입니다. 이력으로만 남습니다.'],
  unknown: ['상태 기록 없음', '', '노트에 확인 상태가 적혀 있지 않습니다.'],
};
export const PROVENANCE: Record<string, Label> = {
  observed: ['원본 확인', 'ok', '코드, 문서, DB 등 원본을 직접 읽고 확인한 내용입니다.'],
  reported: ['전달받음', 'warn', '사람이 알려 준 내용입니다. 대화, Slack 메시지, 사용자 정정처럼 원본 동작으로 직접 확인하지 않은 진술입니다.'],
  inferred: ['추론', '', '여러 단서를 근거로 해석한 내용입니다. 원본에 그대로 적혀 있지는 않습니다.'],
  unknown: ['근거 종류 없음', '', '노트에 근거 종류가 적혀 있지 않습니다.'],
};
export const STATE: Record<string, Label> = {
  read: ['읽음', 'ok', '요청한 범위를 모두 읽었습니다.'],
  partial: ['일부 읽음', 'warn', '요청한 범위 중 일부만 읽었습니다. 읽지 않은 부분은 소스 상세에 적혀 있습니다.'],
  pending_access: ['접근 대기', 'bad', '등록은 했지만 로그인, 권한, 연결 도구가 없어 아직 읽지 못했습니다.'],
  unavailable: ['접근 불가', 'bad', '원본이 삭제됐거나 더 이상 읽을 수 없습니다.'],
  disconnected: ['연결 해제', '', '사용자가 연결을 해제했습니다. 이 소스를 근거로 한 내용은 현재 근거로 쓰지 않습니다.'],
};
export const MARKS: Record<'conflict' | 'local' | 'imported', Label> = {
  conflict: ['충돌, 미해결', 'bad', '내용에 서로 다른 근거나 미해결 질문이 있다는 표시가 적혀 있습니다. 본문에서 무엇이 충돌하는지 확인해 주세요. 충돌을 뜻하는 문구로 찾아 표시하므로, 이미 해결된 충돌도 함께 표시될 수 있습니다.'],
  local: ['내 PC에서 연결', 'ok', '이 PC에서 원본을 직접 연결해 만든 노트입니다. 공유하기로 올리기 전에는 내 PC에만 있습니다.'],
  imported: ['팀 지식에서 가져옴', 'accent', '팀 지식 저장소에서 가져온 노트입니다. 원래 작성자가 확인한 시각과 근거를 그대로 보존합니다.'],
};

// ---- run states (shared by ask / connect / publish / runs) ------------
export const KIND_LABEL: Record<string, string> = { ask: '질문', connect: '연결', fetch: '가져오기', publish: '공유', remove: '정리', magazine: '매거진' };
// Every state shown on the page (run list, run head, progress line, sidebar, tab title) takes its emoji and words
// from here: `waiting` is an open approval, `asking` an open question from the skill, `unpublished` a publish
// preparation not confirmed yet, and `step` a finished run that a later step of the same job continued.
export const STATUS_LABEL: Record<string, string> = { running: '실행 중', waiting: '승인 대기', asking: '답변 대기', done: '완료', failed: '실패',
  cancelled: '취소됨', interrupted: '중단됨(GUI 재시작)', unpublished: '게시 전', step: '이 단계 완료' };
export const STATUS_ICON: Record<string, string> = { running: '⏳', waiting: '✋', asking: '💬', done: '✅', failed: '❌', cancelled: '⏹️',
  interrupted: '⚠️', unpublished: '📝', step: '☑️' };
export const statusText = (key: string) => STATUS_ICON[key] ? `${STATUS_ICON[key]} ${STATUS_LABEL[key]}` : STATUS_LABEL[key] || key;
export const PHASE_LABEL: Record<string, string> = { prepare: ' 준비', fix: ' 변경안', confirm: ' 게시', compose: ' Slack 답변 정리', send: ' Slack 전송' };
