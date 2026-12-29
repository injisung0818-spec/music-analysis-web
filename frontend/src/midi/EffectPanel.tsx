import { effectNames, parameters, readEffects, resetEffect, type Effect, type Effects } from "./effects";
import type { Track } from "./model";
import "./effects.css";

const labels = {eq:"EQ",compressor:"컴프레서",reverb:"리버브"};

export function EffectPanel({track,readonly,change,close}:{
  track:Track; readonly:boolean; change:(effects:Effects,slider?:boolean)=>void; close:()=>void;
}) {
  const effects = readEffects(track.effects);
  function patch(name:Effect, values:Record<string,boolean|number>, slider=false) {
    change({...effects,[name]:{...effects[name],...values}},slider);
  }
  return <section className="msEffects" aria-label={track.name+" 트랙 효과"}>
    <div className="msBar">
      <b title={track.name}>{track.name}</b>
      <span>트랙 효과 · 이 브라우저에 저장 · MIDI 파일에는 미포함</span>
      <button disabled={readonly} onClick={()=>change(readEffects())}>전체 초기화</button>
      <button onClick={close}>닫기</button>
    </div>
    <div className="msEffectsGrid">
      {effectNames.map(name=>{
        const values = effects[name];
        const label = labels[name];
        return <fieldset key={name} disabled={readonly}>
          <legend>{label}</legend>
          <div>
            <button aria-label={label+" 활성화"} aria-pressed={values.enabled}
              onClick={()=>patch(name,{enabled:!values.enabled})}>{values.enabled ? "사용 중" : "우회 중"}</button>
            <button aria-label={label+" 초기화"} onClick={()=>change(resetEffect(effects,name))}>초기화</button>
          </div>
          {Object.entries(parameters[name]).map(([key,[title,min,max,,unit]])=>{
            const value = (values as Record<string,number|boolean>)[key] as number;
            const text = value+unit;
            return <label key={key}>
              {title}
              <input aria-label={label+" "+title} type="range" min={min} max={max} value={value}
                aria-valuetext={text} onChange={e=>patch(name,{[key]:e.currentTarget.valueAsNumber},true)}/>
              <output>{text}</output>
            </label>;
          })}
        </fieldset>;
      })}
    </div>
  </section>;
}
