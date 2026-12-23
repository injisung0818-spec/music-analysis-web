import { useEffect, useRef, useState } from "react";
import { timeMap, type Score } from "./model";
import { applyTiming, denominators, readTiming, type Tempo } from "./tempo";

type Rows = {rows:Tempo[]; change:(rows:Tempo[])=>void; seconds:boolean; cursor:number};
const display = (n:number)=>Number.isFinite(n) ? Number(n.toFixed(6)) : "";

export function TempoRows({rows,change,seconds,cursor}:Rows) {
  function patch(index:number, values:Partial<Tempo>) {
    change(rows.map((r,i)=>i===index ? {...r,...values} : r));
  }
  return <>
    <strong>템포 · 시작 {seconds ? "초" : "틱"} / BPM</strong>
    {rows.map(({at,bpm},i)=><div className="tempoRow" key={i}>
      <input aria-label={`템포 ${i+1} 시작`} type="number" step={seconds ? "any" : 1} min={0}
        disabled={!i} value={display(at)} onChange={e=>patch(i,{at:e.target.valueAsNumber})}/>
      <input aria-label={`BPM ${i+1}`} type="number" min={4} max={999} step="any"
        value={display(bpm)} onChange={e=>patch(i,{bpm:e.target.valueAsNumber})}/>
      <button type="button" disabled={!i} onClick={()=>change(rows.filter((_,j)=>j!==i))}>삭제</button>
    </div>)}
    <button type="button" onClick={()=>change([...rows,{at:cursor,bpm:120}])}>+ 템포 추가</button>
  </>;
}

type Props = {score:Score; seconds:boolean; position:number; apply:(score:Score)=>void; close:()=>void};
export function TempoEditor({score,seconds,position,apply,close}:Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [initial] = useState(()=>readTiming(score,seconds));
  const [tempos,setTempos] = useState(initial.tempos);
  const [meters,setMeters] = useState(initial.meters);
  const [error,setError] = useState("");
  const [cursor] = useState(()=>seconds ? position : timeMap(score.ppq,score.meta).ticks(position));
  useEffect(()=>{
    const el = dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  function submit() {
    try {
      const next = applyTiming(score,{tempos,meters},seconds);
      apply(next);
      close();
    } catch (e) { setError(e instanceof Error ? e.message : "시간 변환에 실패했습니다."); }
  }
  return <dialog className="msTempo" ref={dialog} aria-label="템포·박자 맵"
    onCancel={e=>{e.preventDefault(); e.stopPropagation(); close();}}>
    <h2>템포·박자 맵</h2>
    <p>{seconds ? "원음 기준 · 음표와 이벤트의 초 위치를 유지합니다." :
      `MIDI 기준 · 음표와 이벤트의 틱을 유지합니다. (4분음표당 ${score.ppq}틱)`}</p>
    <p>편집을 연 위치 {display(cursor)}{seconds ? "초" : "틱"}에 추가하고 시작점을 조정하세요.
      박자가 바뀌면 새 마디가 시작됩니다.</p>
    <div className="msTempoList">
      <TempoRows rows={tempos} change={setTempos} seconds={seconds} cursor={cursor}/>
      <strong>박자 · 시작 {seconds ? "초" : "틱"} / 분자 / 분모</strong>
      {meters.map((row,i)=>{
        const patch = (values:Partial<typeof row>)=>setMeters(meters.map((m,j)=>j===i ? {...m,...values} : m));
        return <div className="tempoRow" key={i}>
          <input aria-label={`박자 ${i+1} 시작`} type="number" min={0} step={seconds ? "any" : 1} disabled={!i}
            value={display(row.at)} onChange={e=>patch({at:e.target.valueAsNumber})}/>
          <input aria-label={`분자 ${i+1}`} type="number" min={1} max={255}
            value={display(row.numerator)} onChange={e=>patch({numerator:e.target.valueAsNumber})}/>
          / <select aria-label={`분모 ${i+1}`} value={row.denominator} onChange={e=>patch({denominator:Number(e.target.value)})}>
            {denominators.map(d=><option key={d}>{d}</option>)}
          </select>
          <button disabled={!i} onClick={()=>setMeters(meters.filter((_,j)=>i!==j))}>삭제</button>
        </div>;
      })}
      <button onClick={()=>setMeters([...meters,{at:cursor,numerator:4,denominator:4}])}>+ 박자 추가</button>
    </div>
    {error && <p role="alert">{error}</p>}
    <footer><button onClick={close}>취소</button><button className="primary" onClick={submit}>맵 적용</button></footer>
  </dialog>;
}
