import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { engrave, tempoLabel, type Point } from "./engrave";
import type { Score, Track } from "./model";
import { notation, type Measure, type Notation } from "./notation";
import { printScore } from "./printScore";
import { musicXML } from "./musicxml";
import type { Paper } from "./printLayout";
import type { ExportScore } from "./scoreExport";
import "./staff.css";

const Engraving = memo(function Engraving({bar,clef,positions}:{
  bar:Measure; clef:Notation["clef"]; positions:React.MutableRefObject<Point[]>;
}) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const container = el.current!;
    try {
      positions.current = engrave(container,bar,clef);
    } catch {
      positions.current = [];
      container.textContent = "표기가 복잡한 마디입니다. 피아노 롤에서 확인하세요.";
    }
    return ()=>container.replaceChildren();
  },[bar,clef,positions]);
  return <div className="msEngraving" ref={el} aria-hidden="true"/>;
});

const Bar = memo(function Bar({bar,clef,tick,onSeek,locked}:{
  bar:Measure; clef:Notation["clef"]; tick?:number; onSeek:React.MutableRefObject<(tick:number)=>void>; locked:boolean;
}) {
  const points = useRef<Point[]>([]);
  const cursor = useRef<HTMLElement>(null);
  const active = tick !== undefined;
  useLayoutEffect(()=>{
    if (!cursor.current || tick === undefined) return;
    const list = points.current;
    const i = list.findIndex(p=>p.tick>tick);
    const a = list[i-1], b = list[i];
    const x = a && b ? a.x+(b.x-a.x)*(tick-a.tick)/(b.tick-a.tick) : 98;
    cursor.current.style.left = x+"%";
  },[tick,bar,clef]);
  useLayoutEffect(()=>{
    if (active) cursor.current?.scrollIntoView({block:"nearest",inline:"nearest"});
  },[active,bar]);
  const tempo = tempoLabel(bar);
  return <button className="msMeasure" type="button" aria-label={bar.number+"마디로 이동"}
    aria-current={active ? "location" : undefined} disabled={locked} onClick={()=>onSeek.current(bar.start)}>
    <span><b>{bar.number}</b>{tempo}</span>
    <div className="msPaper">
      <Engraving bar={bar} clef={clef} positions={points}/>
      {active && <i ref={cursor}/>}
    </div>
  </button>;
});

function Output({input,locked}:{input:ExportScore; locked:boolean}) {
  const [format,setFormat] = useState<Paper>("A4");
  const [error,setError] = useState("");
  const [preparing,setPreparing] = useState(false);
  const {data,track,title} = input;
  const unavailable = !track.notes.length ? "이 트랙에는 출력할 음표가 없습니다." :
    data.truncated ? "10,000마디를 초과해 전체 악보를 출력할 수 없습니다." :
    locked ? "녹음을 마친 뒤 출력하세요." : "";
  function download() {
    setError("");
    try {
      const blob = new Blob([musicXML(input)],{type:"application/vnd.recordare.musicxml+xml"});
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = (title.replace(/\.[^.]+$/,"")+"_"+track.name).replace(/[/\:*?"<>|]/g,"_")+".musicxml";
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    } catch (e) { setError(e instanceof Error ? e.message : "MusicXML 생성에 실패했습니다."); }
  }
  async function preview() {
    setError("");
    setPreparing(true);
    try { await printScore(input,format); }
    catch (e) { setError(e instanceof Error ? e.message : "악보 인쇄 준비에 실패했습니다."); }
    finally { setPreparing(false); }
  }
  return <div className="msBar msScoreOutput">
    <select value={format} aria-label="악보 용지" onChange={e=>setFormat(e.target.value as Paper)}>
      <option>A4</option><option>Letter</option>
    </select>
    <button disabled={!!unavailable || preparing} onClick={preview}>{preparing ? "악보 준비 중…" : "PDF 인쇄"}</button>
    <button disabled={!!unavailable} onClick={download}>MusicXML 다운로드</button>
    <span role={error ? "alert" : "status"}>{unavailable || error ||
      (data.approximate ? "표시용으로 정렬한 악보입니다. 원본 MIDI의 타이밍·겹음과 차이가 있습니다." :
        "선택 트랙 전체 · 인쇄 대상에서 ‘PDF로 저장’을 선택하세요.")}</span>
  </div>;
}

const pageSize = 16;

export default function Staff({title,score,track,tick,seek,locked}:{
  title:string; score:Score; track?:Track; tick:number; seek:(tick:number)=>void; locked:boolean;
}) {
  const data = useMemo(()=>track && notation(score,track),[score,track]);
  const paper = useRef<HTMLDivElement>(null);
  const [page,setPage] = useState(0);
  const onSeek = useRef(seek);
  onSeek.current = seek;
  const measures = data?.measures ?? [];
  const active = measures.findIndex(m=>tick<m.end);
  const here = Math.floor(Math.max(0,active<0 ? measures.length-1 : active)/pageSize);
  useLayoutEffect(()=>setPage(here),[here,track]);
  if (!track || !data) return <p className="msStaffHelp">표시할 MIDI 트랙이 없습니다.</p>;
  if (track.channel===9) return <p className="msStaffHelp">채널 10은 GM 드럼입니다. 피아노 롤의 타악기 이름으로 확인하세요. 타악기 오선보는 지원하지 않습니다.</p>;
  return <>
    <Output key={track.id} input={{title,score,track,data}} locked={locked}/>
    <div className="msStaff" key={page} ref={paper}>
      {measures.slice(page*pageSize,(page+1)*pageSize).map(bar=>
        <Bar key={bar.number} bar={bar} clef={data.clef} onSeek={onSeek} locked={locked}
          tick={active===bar.number-1 ? tick : undefined}/>)}
    </div>
    <footer className="msBar msStaffNav">
      <button disabled={!page} onClick={()=>setPage(page-1)}>이전</button>
      <span>{page+1} / {Math.ceil(measures.length/pageSize)}</span>
      <button disabled={(page+1)*pageSize>=measures.length} onClick={()=>setPage(page+1)}>다음</button>
      <button onClick={()=>{
        setPage(here);
        paper.current?.querySelector("[aria-current]")?.scrollIntoView({block:"nearest"});
      }}>현재 마디</button>
      <span>{data.truncated && "첫 10,000마디만 표시 · "}{data.approximate && "미세 타이밍·겹음 근사 · "}
        읽기 전용 · 마디를 눌러 이동 · 복잡한 리듬과 벤드는 피아노 롤에서 확인하세요.</span>
    </footer>
  </>;
}
