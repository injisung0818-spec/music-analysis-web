import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { drumBar, drumCells, drumPitches, editStep, type DrumBar } from "./drumSteps";
import { beatAt } from "./tempo";
import { drums, type Score, type TimeMap, type Track } from "./model";
import "./drumSteps.css";

type Props = {
  score:Score; track:Track; map:TimeMap; tick:number; divisions:number; readonly:boolean; recording:boolean;
  commit:(next:Score)=>void; newId:()=>string; report:(text:string)=>void;
  loop:(bar:DrumBar,cursor:(tick:number|null)=>void)=>()=>void;
};

export function DrumSequencer({score,track,map,tick,divisions,readonly,recording,commit,newId,report,loop}:Props) {
  const current = beatAt(map,tick).bar;
  const [number,setNumber] = useState(current);
  const [cursor,setCursor] = useState<number|null>(null);
  const cancel = useRef<()=>void>();
  const bar = useMemo(()=>drumBar(map,number,score.ppq,divisions),[map,number,score.ppq,divisions]);
  const {cells,outside} = useMemo(()=>drumCells(track,bar),[track,bar]);
  const {meter,steps} = bar;
  const position = cursor ?? tick;
  useEffect(()=>()=>cancel.current?.(),[track.id,map,number]);
  function toggleLoop() {
    if (cursor!==null) return cancel.current?.();
    try {
      cancel.current = loop(bar,setCursor);
      report("");
    } catch (e) { report((e as Error).message); }
  }
  function change(index:number,pitch:number,velocity?:number) {
    if (readonly) return;
    try {
      const next = editStep(score,track.id,steps[index],pitch,
        velocity===undefined ? {toggle:newId()} : {velocity});
      if (next!==score) commit(next);
    } catch (e) { report((e as Error).message); }
  }
  return <>
    <div className="msBar dsNav">
      <button disabled={number===1} onClick={()=>setNumber(number-1)}>이전</button>
      <strong>{number}마디</strong>
      <button disabled={bar.end>=0x0fffffff} onClick={()=>setNumber(number+1)}>다음</button>
      <button onClick={()=>setNumber(current)}>현재 마디</button>
      <span>{meter.beats}/{meter.denominator} · {steps.length}스텝 · {score.ppq} PPQ</span>
      <button disabled={recording || !steps.length} aria-pressed={cursor!==null} onClick={toggleLoop}>
        {cursor===null ? "드럼 루프 재생" : "루프 정지"}
      </button>
      <span>선택 트랙 한 마디 · 격자 밖과 다른 타악기 {outside}개 포함</span>
    </div>
    <div className="dsScroll">
      <table aria-label="GM 드럼 스텝">
        <thead><tr><th>CH 10</th>{steps.map(({start,end,beat},i)=>
          <th key={start} data-beat={beat} aria-current={position>=start && position<end ? "step" : undefined}
            title={start+"틱"}>{i+1}</th>)}</tr></thead>
        <tbody>{drumPitches.map((pitch,row)=><tr key={pitch}
          style={{"--pad":[ "#f4b86b","#70d7ed","#70dca2","#70dca2","#f4b86b","#70d7ed","#70dca2"][row]} as CSSProperties}>
          <th scope="row"><small>{pitch}</small>{drums[pitch]}</th>
          {steps.map(({start,end,beat},i)=>{
            const hits = cells.get(pitch)?.get(start);
            const hit = hits?.[0];
            const locked = !!hits && hits.length>1;
            const label = drums[pitch]+" "+(i+1)+"스텝";
            return <td key={start} data-beat={beat} data-current={position>=start && position<end}>
              <button aria-label={label} aria-pressed={!!hit} disabled={readonly || locked}
                title={locked ? "겹친 음표는 피아노 롤에서 편집하세요." : label+" · "+start+"틱"}
                onClick={()=>change(i,pitch)}>{locked ? "겹침" : hit ? "●" : ""}</button>
              {hit && !locked && <input key={hit.id+"-"+hit.velocity} type="number" min={1} max={127}
                aria-label={label+" Velocity"} defaultValue={hit.velocity} disabled={readonly}
                onKeyDown={e=>{
                  if (e.key==="Escape") e.currentTarget.value=String(hit.velocity);
                  if (e.key==="Enter" || e.key==="Escape") e.currentTarget.blur();
                }}
                onBlur={e=>{
                  const value = e.currentTarget.valueAsNumber;
                  e.currentTarget.value=String(hit.velocity);
                  if (Number.isInteger(value) && value>=1 && value<=127) change(i,pitch,value);
                  else report("Velocity는 1~127의 정수로 입력하세요.");
                }}/>}
            </td>;
          })}
        </tr>)}</tbody>
      </table>
    </div>
    <div className="msBar"><span>{readonly ? "읽기 전용" :
      "패드를 눌러 추가·삭제 · 아래 숫자로 Velocity 수정 (1~127) · 겹친 음표와 격자 밖 음표는 피아노 롤에서 편집하세요."}</span></div>
  </>;
}
