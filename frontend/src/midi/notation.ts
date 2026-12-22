import { durationTicks, endOf, timeMap, type Note, type Score, type Track } from "./model.ts";

// Integer notation units can represent both binary and ternary divisions.
// Playback and seeking always use the source ticks, including partial bars.
export const quarter = 96;
export type Head = { id:string; pitch:number; tieIn:boolean; tieOut:boolean };
export type SymbolData = {
  offset:number; units:number; denominator:number; dotted:boolean;
  triplet?:number; heads:Head[];
};
export type Measure = {
  number:number; start:number; end:number; beats:number; denominator:number; beatTicks:number;
  tempos:{tick:number; bpm:number}[]; symbols:SymbolData[];
};
export type Notation = {
  clef:"bass"|"treble"; measures:Measure[]; approximate:boolean; truncated:boolean;
};

const values = [1,2,4,8,16,32,64,128].flatMap(denominator => {
  const units = 4 * quarter / denominator;
  return [{denominator, units:units*1.5, dotted:true},{denominator,units,dotted:false}];
}).filter(v=>Number.isInteger(v.units));
type Span = { note:Note; from:number; to:number };

// Two interior divisions distinguish a triplet from an isolated off-grid attack.
// Prefer the widest complete group, without changing the grid elsewhere.
function groups(edges:number[], length:number) {
  const result = new Map<number,number>();
  for (let at=0; at<length;) {
    const size = [192,96,48,24].find(width => {
      if (at % width || at+width > length) return false;
      const step = width/3;
      const tolerance = Math.min(3,step/5);
      const inside = edges.filter(x=>x>at+tolerance && x<at+width-tolerance);
      const near = (x:number,n:number) => Math.abs(x-at-step*n) <= tolerance;
      return inside.some(x=>near(x,1)) && inside.some(x=>near(x,2)) &&
        inside.every(x=>near(x,1) || near(x,2));
    });
    if (size) result.set(at,size);
    at += size ?? 24;
  }
  return result;
}

function fill(bar:Measure, notes:Note[], ppq:number) {
  const exact = (bar.end-bar.start)*quarter/ppq;
  const length = Math.max(3,Math.round(exact/3)*3);
  let approximate = Math.abs(exact-length) > .001;
  const local = (tick:number) => (tick-bar.start)*quarter/ppq;
  const edges = notes.flatMap(n=>[local(n.start),local(endOf(n))]);
  const tuplets = groups(edges,length);
  const snap = (value:number) => {
    if (value <= 0) return 0;
    if (value >= exact) return length;
    let unit = 12;
    let origin = 0;
    for (const [at,width] of tuplets) {
      if (at <= value && value < at+width) { unit = width/3; origin = at; break; }
    }
    const rounded = Math.min(length,origin + Math.round((value-origin)/unit)*unit);
    if (Math.abs(rounded-value) > .001) approximate = true;
    return rounded;
  };
  const cuts = new Set([0,length]);
  for (const [at,width] of tuplets) for (let i=0;i<=3;i++) cuts.add(at+width*i/3);
  const spans:Span[] = [];
  for (const note of notes) {
    let from = snap(local(note.start)), to = snap(local(endOf(note)));
    if (to <= from) {
      approximate = true;
      // Keep very short attacks visible, without crossing a barline.
      const last = from === length;
      const closest = last ? from-1 : from;
      const slot = [...tuplets].find(([at,width])=>closest>=at && closest<at+width);
      const unit = slot ? slot[1]/3 : 12;
      if (last) from = Math.max(0,length-unit);
      to = Math.min(length,from+unit);
    }
    spans.push({note,from,to});
    cuts.add(from);
    cuts.add(to);
  }

  const boundaries = [...cuts].sort((a,b)=>a-b);
  for (let i=1;i<boundaries.length;i++) {
    let offset = boundaries[i-1];
    const limit = boundaries[i];
    const sounding = spans.filter(s=>s.from<=offset && s.to>offset).sort((a,b)=>a.note.pitch-b.note.pitch);
    const unique = sounding.filter((s,j)=>s.note.pitch !== sounding[j-1]?.note.pitch);
    if (unique.length !== sounding.length) approximate = true;
    const group = [...tuplets].find(([at,width])=>offset>=at && offset<at+width);
    while (offset < limit) {
      const remaining = limit-offset;
      const value = group ? {units:remaining,denominator:8*quarter/group[1],dotted:false} :
        values.find(v=>v.units<=remaining);
      if (!value) { approximate = true; break; }
      const last = offset+value.units;
      const heads = unique.map(({note,from,to})=>({
        id:note.id,pitch:note.pitch,
        tieIn:from<offset || note.start<bar.start,
        tieOut:to>last || endOf(note)>bar.end,
      }));
      bar.symbols.push({...value, offset, heads, triplet:group?.[0]});
      offset = last;
    }
  }
  return approximate;
}

export function notation(score:Score, track:Track):Notation {
  const {ppq,meta} = score;
  const map = timeMap(ppq,meta);
  const pitches = track.notes.map(n=>n.pitch).sort((a,b)=>a-b);
  const clef = pitches[Math.floor(pitches.length/2)] < 60 ? "bass" : "treble";
  const result:Notation = {clef, measures:[], approximate:false, truncated:false};
  if (track.channel===9) return result;
  // A release just after a downbeat should not create a tiny tied attack.
  function barline(tick:number) {
    const m = map.meter(tick);
    const width = m.unit*m.beats;
    let near = m.tick + Math.round((tick-m.tick)/width)*width;
    // A signature change can truncate the final bar of this meter.
    const next = map.meter(tick+ppq/16).tick;
    if (next > tick && Math.abs(next-tick)<Math.abs(near-tick)) near = next;
    if (Math.abs(tick-near) < ppq/16) return near;
    return tick;
  }
  const notes = track.notes.map(note=>{
    const start = barline(note.start), stop = barline(endOf(note));
    if (stop<=start || (start===note.start && stop===endOf(note))) return note;
    result.approximate = true;
    return {...note,start,length:stop-start};
  }).sort((a,b)=>a.start-b.start);
  const end = Math.max(1,durationTicks(score));
  const tempos = meta.filter(m=>m.event.type==="setTempo");
  let start = 0, cursor = 0, tempo = 0, meterIndex = 0;
  let active:Note[] = [];
  while (start < end) {
    // Bound work for malformed files with millions of empty measures.
    if (result.measures.length === 10000) { result.truncated = true; break; }
    while (map.meters[meterIndex+1]?.tick<=start) meterIndex++;
    const {beats,unit,denominator} = map.meters[meterIndex];
    const stop = Math.min(start+beats*unit,map.meters[meterIndex+1]?.tick ?? Infinity);
    const bar:Measure = {number:result.measures.length+1,start,end:stop,beats,denominator,beatTicks:unit,
      tempos:[{tick:start,bpm:6e7/map.tempo(start).us}],symbols:[]};
    while (tempo<tempos.length && tempos[tempo].tick<stop) {
      const tick = tempos[tempo++].tick;
      if (tick>bar.tempos[bar.tempos.length-1].tick) bar.tempos.push({tick,bpm:6e7/map.tempo(tick).us});
    }
    active = active.filter(n=>endOf(n)>start);
    while (cursor<notes.length && notes[cursor].start<stop) active.push(notes[cursor++]);
    if (fill(bar,active,ppq)) result.approximate = true;
    result.measures.push(bar);
    start = stop;
  }
  return result;
}
