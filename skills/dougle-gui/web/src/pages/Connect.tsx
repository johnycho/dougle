import { useRef } from 'react';
import { startRun } from '../lib/runs';
import { useFocusView } from '../lib/view';
import { FlowGuide, useRunOut } from './common';

export function PageConnect() {
  const out = useRunOut();
  const target = useRef<HTMLInputElement>(null);
  useFocusView();
  return (
    <>
      <h1>연결하기</h1><p className="sub">원본 자료를 읽어 업무 지식으로 정리합니다. 원본은 읽기만 하고 바꾸지 않습니다.</p>
      <FlowGuide active="connect" />
      <div className="notice ok">연결한 지식은 내 PC에만 저장됩니다. 팀과 나누려면 <a href="#/publish">공유하기</a>를 실행해 주세요.</div>
      <form className="panel" id="connect" onSubmit={ev => { ev.preventDefault(); out.start(() => startRun('connect', (target.current?.value || '').trim())); }}>
        <label htmlFor="connect-target" style={{ marginTop: 0 }}>연결할 자료</label>
        <input type="text" id="connect-target" name="target" ref={target} placeholder="로컬 경로, GitHub, Confluence 링크 등 (예: ~/work/receiving-service)" />
        <p className="hint">Confluence, DB 등은 Claude 에 해당 서비스 연결이 있어야 읽을 수 있습니다.</p>
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}><button className="primary">연결하기</button></div></form>
      {out.node}
    </>
  );
}
