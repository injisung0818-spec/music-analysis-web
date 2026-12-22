import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Accidental, Dot, Formatter, Renderer, Stave, StaveNote, StaveTie, Tuplet, Voice } from "vexflow/bravura";
import type { Score, Track } from "./model";
import { notation, type Measure, type Notation } from "./notation";
import "./staff.css";

const names = ["c","c#","d","d#","e","f","f#","g","g#","a","a#","b"];
const key = (pitch:number) => names[pitch%12]+"/"+(Math.floor(pitch/12)-1);
type Point = {tick:number; x:number};

function engrave(container:HTMLDivElement, bar:Measure, clef:Notation["clef"]) {
  const renderer = new Renderer(container,Renderer.Backends.SVG);
  const ctx = renderer.getContext();
  const rest = clef === "treble" ? "b/4" : "d/3";
  const notes = bar.symbols.map(symbol => {
    const sounding = symbol.heads.length > 0;
    const note = new StaveNote({
      clef, auto_stem:true, keys:sounding ? symbol.heads.map(h=>key(h.pitch)) : [rest],
      duration:String(symbol.denominator)+(symbol.dotted ? "d" : "")+(sounding ? "" : "r"),
    });
    if (symbol.dotted) Dot.buildAndAttach([note],{all:true});
    return note;
  });
  const tuplets:Tuplet[] = [];
  bar.symbols.forEach(({triplet},i)=>{
    if (triplet !== undefined && triplet !== bar.symbols[i-1]?.triplet)
      tuplets.push(new Tuplet(notes.slice(i,i+3),{num_notes:3,notes_occupied:2,bracketed:true}));
  });
  const voice = new Voice({num_beats:bar.beats,beat_value:bar.denominator}).setStrict(false).addTickables(notes);
  Accidental.applyAccidentals([voice],"C");
  const formatter = new Formatter().joinVoices([voice]);
  const width = Math.ceil(Math.max(260,120+notes.length*38,140+formatter.preCalculateMinTotalWidth([voice])));
  renderer.resize(width,150);
  const stave = new Stave(8,13,width-16).addClef(clef).addTimeSignature(bar.beats+"/"+bar.denominator);
  stave.setContext(ctx).draw();
  formatter.formatToStave([voice],stave);
  voice.draw(ctx,stave);
  tuplets.forEach(t=>t.setContext(ctx).draw());

  bar.symbols.forEach((symbol,i)=>symbol.heads.forEach((head,j)=>{
    if (head.tieIn && !i)
      new StaveTie({last_note:notes[i],last_indices:[j]}).setContext(ctx).draw();
    if (!head.tieOut) return;
    const target = bar.symbols[i+1]?.heads.findIndex(h=>h.id===head.id);
    if (target === -1) return;
    new StaveTie({first_note:notes[i],first_indices:[j],last_note:notes[i+1],last_indices:[target ?? j]})
      .setContext(ctx).draw();
  }));

  // Include ledger lines, stems and tuplet brackets outside the normal stave.
  const svg = container.querySelector("svg")!;
  const box = svg.getBBox();
  const top = Math.min(0,Math.floor(box.y)-8);
  const height = Math.max(141,Math.ceil(box.y+box.height)+8)-top;
  svg.setAttribute("viewBox",`0 ${top} ${width} ${height}`);
  svg.setAttribute("height",String(height));
  const length = bar.symbols.reduce((sum,s)=>sum+s.units,0);
  const points:Point[] = notes.map((note,i)=>({
    tick:bar.start+bar.symbols[i].offset/length*(bar.end-bar.start),
    x:note.getAbsoluteX()/width*100,
  }));
  points.push({tick:bar.end,x:98});
  return points;
}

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
  const tempo = bar.tempos.map(({bpm,tick})=>{
    const beat = 1+(tick-bar.start)/bar.beatTicks;
    return (tick===bar.start ? "" : Number(beat.toFixed(2))+"박부터 ")+"♩ = "+Number(bpm.toFixed(2));
  }).join("  ·  ");
  return <button className="msMeasure" type="button" aria-label={bar.number+"마디로 이동"}
    aria-current={active ? "location" : undefined} disabled={locked} onClick={()=>onSeek.current(bar.start)}>
    <span><b>{bar.number}</b>{tempo}</span>
    <div className="msPaper">
      <Engraving bar={bar} clef={clef} positions={points}/>
      {active && <i ref={cursor}/>}
    </div>
  </button>;
});

const pageSize = 16;

export default function Staff({score,track,tick,seek,locked}:{
  score:Score; track?:Track; tick:number; seek:(tick:number)=>void; locked:boolean;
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
