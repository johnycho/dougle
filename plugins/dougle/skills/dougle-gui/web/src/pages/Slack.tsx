import { useEffect, useRef, useState, type ReactNode } from 'react';
import { destKind } from '../components/SlackSend';
import { ErrorBox, ListTable, PencilIcon, tok, Loading } from '../components/ui';
import { api, type Err } from '../lib/api';
import { destId } from '../lib/slackText';
import type { Destination, DestinationsState } from '../lib/types';
import { useLoad } from './Knowledge';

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
      <p className="hint" title="목록은 이 PC 의 ~/.dougle-gui/slack-destinations.json 에 저장합니다.">질문하기 답변 아래 "Slack으로 전송"을 누르면 여기서 고른 곳에 내 계정으로 보냅니다.</p>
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

export function PageSlack() {
  const load = useLoad(() => api<DestinationsState>('/api/slack/destinations'));
  if (load.state === 'loading') return <Loading />;
  if (load.state === 'error') return <ErrorBox err={load.err} />;
  return <>
    <h1>개인 Slack 전송 대상</h1>
    <details className="panel">
      <summary>개인 전송 설정 안내</summary>
      <p>Claude Code를 선택하면 내 DM을 포함한 모든 수동 전송에 Slack MCP를 사용합니다. 좌하단 Slack에서 연결 또는 재연결을 누른 뒤 터미널에서 /mcp → Slack을 선택하세요.</p>
      <p>Codex에서는 내 DM을 포함한 모든 수동 전송에 브라우저 전송 프로그램만 사용합니다. PC 브라우저에서 Slack에 로그인해 주세요. GUI 설정 폴더의 <code>manual-slack-command</code>에 개인 전송 프로그램의 절대 경로를 한 줄로 저장하세요. 환경변수 <code>DOUGLE_MANUAL_SLACK_COMMAND</code>를 지정하면 그 경로를 먼저 사용합니다.</p>
      <p>전송을 시작할 때 선택한 에이전트를 따릅니다. 대상과 본문을 확인하고 전송을 누르면 각 대상에 한 번씩 보냅니다. 결과가 불확실하면 Slack에서 먼저 확인해 주세요.</p>
    </details>
    <DestPanel initial={load.data} />
  </>;
}
