import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Plug, X } from "lucide-react";
import { offline, pluginMatch, receive, type Catalog, type Plugin } from "./plugins";
import type { Track } from "./model";

import type { RouteState, Ticket } from "./pluginRoute";

export const PluginCatalog = createContext<Catalog & {ticket?:Ticket; recover?:()=>void}>(offline);
export const PluginPlayback = createContext<{
  states:Record<string, RouteState>; toggle:(track:Track)=>void;
}>({states:{}, toggle:()=>{}});
const local = ["http://localhost:8282", "http://127.0.0.1:8282", "http://127.0.0.1:18334"].includes(location.origin);
type Connection = { socket: WebSocket; token: string; id: number; state: Catalog; pcm:boolean;
  grants: Map<number, (ticket?:string)=>void> };

export function usePluginHost() {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const current = useRef<Connection>();
  const [catalog, setCatalog] = useState(offline);
  const connected = catalog.phase !== "offline" && catalog.phase !== "connecting";
  const scanning = catalog.phase === "scanning";

  function close() {
    const conn = current.current;
    current.current = undefined;
    if (conn) {
      conn.grants.forEach(finish => finish());
      conn.token = "";
      conn.socket.close();
    }
  }
  useEffect(() => close, []);

  function connect() {
    const field = input.current!;
    if (!local || !field.reportValidity()) return;
    let code = field.value.trim();
    field.value = "";
    close();
    setCatalog({...offline, phase:"connecting", message:"인증 중…"});
    let socket: WebSocket;
    try {
      socket = new WebSocket("ws://127.0.0.1:18333/plugins");
    } catch {
      setCatalog({...offline, message:"브라우저에서 로컬 연결을 허용하지 않았습니다."});
      return;
    }
    const conn: Connection = {socket, token:"", id:1, state:offline, pcm:false, grants:new Map()};
    current.current = conn;
    const deadline = window.setTimeout(() => socket.close(), 10000);
    socket.onopen = () => {
      if (current.current !== conn) return;
      socket.send(JSON.stringify({v:1, id:1, type:"pair", code}));
      code = "";
    };
    socket.onmessage = ({data}) => {
      if (current.current !== conn) return;
      try {
        const msg = JSON.parse(data);
        if (!conn.token) {
          if (msg.v !== 1 || msg.id !== 1 || msg.type !== "ready" || !msg.formats.includes("macOS-arm64-vst3")
            || typeof msg.session !== "string" || !msg.session) throw Error();
          window.clearTimeout(deadline);
          conn.token = msg.session;
          conn.pcm = msg.pcm === 1;
          setCatalog({...offline, phase:"ready", message:"연결됨 · 허용한 폴더에서 악기를 검색하세요."});
        } else {
          const grant = conn.grants.get(msg.id);
          if (grant) {
            grant(msg.v === 1 && msg.type === "ticket" ? msg.ticket : undefined);
            return;
          }
          if (msg.id !== conn.id) return;
          conn.state = receive(conn.state, conn.id, msg);
          setCatalog(conn.state);
        }
      } catch {
        socket.close();
      }
    };
    socket.onclose = e => {
      window.clearTimeout(deadline);
      code = "";
      if (current.current !== conn) return;
      current.current = undefined;
      const message = e.code === 1008 ? "인증 거부 · 코드와 유효 시간을 확인하세요." :
        conn.token ? "연결 끊김 · 기본 음색으로 재생 중" : "연결 실패 · 관리자 실행 여부와 승인된 주소를 확인하세요.";
      conn.grants.forEach(finish => finish());
      conn.token = "";
      setCatalog({...offline, message});
    };
  }
  function command(type: "scan" | "cancel" | "retry") {
    const conn = current.current;
    if (!conn?.token || conn.socket.readyState !== WebSocket.OPEN) return;
    conn.state = offline;
    setCatalog({...offline, phase:"scanning", message:type === "cancel" ? "취소 중…" : "검색 준비 중…"});
    conn.socket.send(JSON.stringify({v:1, id:++conn.id, session:conn.token, type}));
  }

  const controls = <>
    <button onClick={() => dialog.current?.showModal()} aria-label="가상악기 관리자">
      <Plug/>{scanning ? "악기 검색 중" : connected ? `VST3 · ${catalog.items.length}` : "가상악기"}
    </button>
    <dialog className="msHost" ref={dialog} aria-label="로컬 가상악기" onKeyDown={e => e.stopPropagation()}
      onClose={() => { if (input.current) input.current.value = ""; }}>
      <button className="msHostClose" aria-label="관리자 닫기" onClick={() => dialog.current?.close()}><X/></button>
      <h2>로컬 가상악기</h2>
      <p>macOS Apple Silicon · VST3 검색 및 재생</p>
      <p>AU와 Windows·Linux는 미지원입니다. 믹서에서 악기를 선택하고 활성화하세요. 선택만 저장되며 연결을 다시 맺으면 직접 활성화해야 합니다.</p>
      <strong role="status">{catalog.message}</strong>
      {!local ? <p>승인된 로컬 UI 주소로 열어 주세요.</p> :
        connected ? <>
          <div className="msHostActions">
            {scanning ? <button onClick={() => command("cancel")}>검색 취소</button> :
              <button className="primary" onClick={() => command("scan")}>악기 검색</button>}
            {!scanning && catalog.failures.length > 0 && <button onClick={() => command("retry")}>격리 항목 재시도</button>}
            <button onClick={() => {close(); setCatalog(offline);}}>연결 해제</button>
          </div>
          {catalog.failures.map(issue => <p key={issue}>{issue}</p>)}
          {catalog.items.map(item => <p key={item.cid}>{item.name} <code>{item.cid}</code></p>)}
        </> : <>
          <p>로컬 관리자를 실행하고 터미널에 표시된 일회용 코드를 입력하세요. 코드는 2분간 유효합니다.</p>
          <div className="msHostActions">
            <input ref={input} aria-label="일회용 코드" type="password" autoComplete="off" required
              placeholder="일회용 코드" pattern="[a-f0-9]{16}" maxLength={16}
              onKeyDown={e => { if (e.key === "Enter" && catalog.phase === "offline") connect(); }}/>
            <button className="primary" disabled={catalog.phase === "connecting"} onClick={connect}>연결</button>
          </div>
        </>}
    </dialog>
  </>;
  const ticket: Ticket = (cid, rate) => new Promise((resolve, reject) => {
    const conn = current.current;
    if (!conn?.pcm || !conn.token || conn.socket.readyState !== WebSocket.OPEN) return reject();
    const id = ++conn.id;
    const timeout = window.setTimeout(() => conn.grants.get(id)?.(), 5000);
    conn.grants.set(id, value => {
      clearTimeout(timeout);
      conn.grants.delete(id);
      if (typeof value === "string" && value) resolve(value);
      else reject();
    });
    conn.socket.send(JSON.stringify({v:1, id, session:conn.token, type:"ticket", cid, rate}));
  });
  function recover() {
    if (!connected) dialog.current?.showModal();
    else if (!scanning) command("scan");
  }
  return {catalog:{...catalog, recover, ticket:catalog.phase === "complete" && current.current?.pcm ? ticket : undefined}, controls};
}

export function PluginChoice({track, disabled, choose}: {
  track: Track; disabled: boolean; choose: (plugin?: Plugin) => void;
}) {
  const {states, toggle} = useContext(PluginPlayback);
  const catalog = useContext(PluginCatalog);
  const {items, phase, ticket, recover} = catalog;
  const selected = track.plugin;
  const state = selected && states[track.id]?.cid === selected.cid ? states[track.id] : undefined;
  const active = state?.phase === "active";
  const enabled = active || state?.phase === "loading";
  const label = enabled ? "비활성화" : "활성화";
  const bends = selected && (track.events.some(e => e.event.type === "pitchBend") ||
    track.notes.some(note => note.bends.length));
  const match = selected && pluginMatch(selected,catalog);
  const unavailable = match?.status==="missing" || match?.status==="unchecked";
  const connected = phase==="ready" || phase==="complete";
  const lookup = phase==="scanning" ? "검색 중" : connected ? "재검색" : "관리자 열기";
  const reason = match?.status==="missing" ? "누락" : "미확인";
  const guidance = match?.status==="missing" ?
    (match.sameName ? "이름은 같지만 ID가 다릅니다. 직접 선택하거나 설치 후 재검색하세요." :
      "악기를 설치한 뒤 재검색하거나 다른 악기를 선택하세요.") :
    match?.status==="unchecked" ?
    (phase==="scanning" ? "검색 결과를 기다리는 중입니다." : !connected ? "관리자 연결 후 검색하세요." :
      catalog.failures.length ? "검색 오류를 확인하고 재검색하세요." : "설치한 악기를 검색하세요.") :
    match?.status==="renamed" ? "같은 ID의 새 이름 · "+match.item.name :
    state?.phase==="failed" ? "연결 실패 · 다시 활성화하세요." :
    !ticket ? "재생 가능한 관리자에 연결하세요." :
    !enabled && !bends ? "검색됨 · 활성화하면 악기로 재생됩니다." : "";
  return <>
  <div className="msPlugin">
    <select aria-label={track.name+" 가상악기"} value={selected?.cid ?? ""}
      disabled={disabled || (!selected && !items.length)}
      title={selected ? selected.name+" · "+selected.cid : "가상악기 관리자에서 먼저 검색하세요."}
      onChange={e => choose(items.find(item => item.cid === e.target.value))}>
      <option value="">가상악기 없음</option>
      {selected && unavailable && <option value={selected.cid} disabled>{reason} · {selected.name}</option>}
      {items.map(item => <option key={item.cid} value={item.cid}>{item.name} · {item.cid}</option>)}
    </select>
    <span title={active ? `악기 지연 ${state.latency} 프레임 · 누락 ${state.gaps}/${state.total} 블록` : undefined}>
      {bends ? "피치 벤드 · 기본" : active ? "VST3 출력" : enabled ? "준비 중 · 기본" : "기본 음색"}
    </span>
    {selected && <button disabled={disabled || (!enabled && (!ticket || unavailable || !!bends))}
      aria-label={track.name+" 가상악기 "+label} onClick={() => toggle(track)}>{label}</button>}
  </div>
  {selected && <div className="msPluginHelp">
    <span title={selected.name+" · "+selected.cid}>
      {unavailable ? reason : active ? "연결됨" : "설치 확인"} · {selected.name} · {selected.cid.slice(0,8)}
    </span>
    {guidance && <span>{guidance}</span>}
    {unavailable && !disabled && <button disabled={phase==="scanning" || phase==="connecting"}
      aria-label={track.name+" "+lookup} onClick={recover}>{lookup}</button>}
  </div>}
  </>;
}
