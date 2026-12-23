import { byStart, endOf, timeMap, type Score, type Timed, type TimeMap } from "./model.ts";

export type Tempo = { at:number; bpm:number };
export type Meter = { at:number; numerator:number; denominator:number; metronome?:number; thirtyseconds?:number };
export type Timing = { tempos:Tempo[]; meters:Meter[] };
export const denominators = [1,2,4,8,16,32,64,128];
const maxTick = 0x0fffffff;

function checked(tick:number) {
  if (!Number.isInteger(tick) || tick<0 || tick>maxTick) throw Error("MIDI 틱 범위를 벗어납니다.");
  return tick;
}

function ordered<T extends {at:number}>(rows:T[], seconds:boolean) {
  const sorted = [...rows].sort((a,b)=>a.at-b.at);
  if (sorted[0]?.at!==0) throw Error("시작 위치 0의 템포와 박자가 필요합니다.");
  sorted.forEach(({at},i)=>{
    if (!Number.isFinite(at) || at<0) throw Error("위치는 0 이상의 숫자로 입력하세요.");
    if (!seconds) checked(at);
    if (i && at===sorted[i-1].at) throw Error("같은 종류의 구간 위치가 중복됩니다.");
  });
  return sorted;
}

export function readTiming(score:Score, seconds:boolean):Timing {
  const map = timeMap(score.ppq,score.meta);
  const tempos = new Map<number,Tempo>([[0,{at:0,bpm:120}]]);
  const meters = new Map<number,Meter>([[0,{at:0,numerator:4,denominator:4}]]);
  for (const {tick,event} of score.meta) {
    const at = seconds ? map.seconds(tick) : tick;
    if (event.type==="setTempo") {
      const bpm = 6e7/event.microsecondsPerBeat;
      // Prefer the entered decimal when it encodes to the same MIDI value.
      const rounded = Number(bpm.toFixed(2));
      tempos.set(tick,{at,bpm:Math.round(6e7/rounded)===event.microsecondsPerBeat ? rounded : bpm});
    }
    if (event.type==="timeSignature") {
      const {numerator,denominator,metronome,thirtyseconds} = event;
      meters.set(tick,{at,numerator,denominator,metronome,thirtyseconds});
    }
  }
  return {tempos:[...tempos.values()],meters:[...meters.values()]};
}

// Integrate from the previous representable boundary, carrying its rounding error.
export function tempoEvents(ppq:number, rows:Tempo[], seconds:boolean):Timed[] {
  let last = 0, start = 0, us = 500000;
  return ordered(rows,seconds).map(({at,bpm},i)=>{
    if (!Number.isFinite(bpm) || bpm<4 || bpm>999) throw Error("BPM은 4~999 사이로 입력하세요.");
    const tick = checked(seconds ? Math.round(last+(at-start)*ppq*1e6/us) : at);
    if (i && tick<=last) throw Error("템포 위치가 같은 틱에 겹칩니다.");
    start += (tick-last)*us/(ppq*1e6);
    last = tick;
    us = Math.round(6e7/bpm);
    return {tick,event:{type:"setTempo",microsecondsPerBeat:us,deltaTime:0}};
  });
}

export function applyTiming(score:Score, timing:Timing, seconds:boolean):Score {
  const {ppq} = score;
  const old = timeMap(ppq,score.meta);
  const meta = tempoEvents(ppq,timing.tempos,seconds);
  const next = timeMap(ppq,meta);
  const convert = (tick:number)=>checked(seconds ? next.ticks(old.seconds(tick)) : tick);
  const move = (item:Timed)=>({...item,tick:convert(item.tick)});
  let previous = -1;
  for (const {at,numerator,denominator,metronome=24,thirtyseconds=8} of ordered(timing.meters,seconds)) {
    if (!Number.isInteger(numerator) || numerator<1 || numerator>255 || !denominators.includes(denominator))
      throw Error("박자 분자는 1~255 정수, 분모는 1~128의 2의 거듭제곱으로 입력하세요.");
    const tick = checked(seconds ? next.ticks(at) : at);
    if (tick<=previous) throw Error("박자 위치가 같은 틱에 겹칩니다.");
    previous = tick;
    meta.push({tick,event:{type:"timeSignature",deltaTime:0,numerator,denominator,metronome,thirtyseconds}});
  }
  for (const item of score.meta) {
    if (item.event.type!=="setTempo" && item.event.type!=="timeSignature") meta.push(move(item));
  }
  meta.sort((a,b)=>a.tick-b.tick);
  const tracks = !seconds ? score.tracks : score.tracks.map(track=>({
    ...track, events:track.events.map(move),
    notes:track.notes.map(note=>{
      const start = convert(note.start);
      const length = convert(endOf(note))-start;
      if (length<1) throw Error("변환 후 한 틱보다 짧은 음표가 있습니다. BPM을 높여 주세요.");
      const bends = note.bends.map(({fraction,value})=>({
        fraction:(convert(note.start+Math.round(note.length*fraction))-start)/length,value
      }));
      return {...note,start,length,bends};
    }).sort(byStart)
  }));
  return {...score,meta,tracks,end:Math.max(convert(score.end),meta[meta.length-1].tick)};
}

// A new signature starts a new bar, even in the middle of a beat.
export function beatAt(map:TimeMap, tick:number) {
  const m = map.meter(tick);
  const index = Math.floor((tick-m.tick)/m.unit);
  const start = m.tick+index*m.unit;
  return {bar:m.bar+Math.floor(index/m.beats),beat:index%m.beats+1,start,
    next:Math.min(start+m.unit,map.nextMeter(start)?.tick ?? Infinity)};
}
